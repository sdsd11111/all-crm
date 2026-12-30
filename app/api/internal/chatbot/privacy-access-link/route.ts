import { prisma } from '@/lib/prisma'
import { authenticateChatbotRequest } from '@/lib/chatbot/auth'
import { getChatbotDb } from '@/lib/chatbot/db'
import { ChatbotHttpError } from '@/lib/chatbot/errors'
import { chatbotErrorResponse, chatbotJson } from '@/lib/chatbot/http'
import { isPrivacyClient, issuePrivacyEditLink, issuePrivacyNoticeLink } from '@/lib/chatbot/privacy-notice'
import { sendTextViaEvolution } from '@/lib/chatbot/evolution-send'
import { findZernioConversationIdByPhone, sendTextViaZernio } from '@/lib/chatbot/zernio'

export const dynamic = 'force-dynamic'

const recentSends = new Map<string, number>()
const MIN_INTERVAL_MS = 60 * 1000

/**
 * Solicitud de enlace personal desde /politicas (landing):
 * el cliente ingresa cédula o número y su enlace se envía SOLO al WhatsApp registrado.
 * La respuesta es siempre genérica para no revelar si el dato existe.
 */
export async function POST(req: Request) {
  try {
    const { tenant: authTenant } = await authenticateChatbotRequest(req)
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ChatbotHttpError(400, 'Solicitud inválida')
    }
    const input = body as Record<string, unknown>
    const digits = typeof input.query === 'string' ? input.query.replace(/\D/g, '') : ''
    if (!/^\d{7,15}$/.test(digits)) {
      throw new ChatbotHttpError(400, 'Ingresa una cédula o un número de teléfono válido')
    }

    // La landing puede indicar la empresa (slug); si no, se usa la empresa de la credencial.
    const requestedSlug = typeof input.tenantSlug === 'string' ? input.tenantSlug.trim().toLowerCase() : ''
    const tenant = requestedSlug && requestedSlug !== authTenant.slug
      ? await prisma.tenant.findFirst({
          where: { slug: requestedSlug, isActive: true },
          select: { id: true, slug: true },
        })
      : { id: authTenant.id, slug: authTenant.slug }
    if (!tenant) return chatbotJson({ success: true })

    const integration = await prisma.chatbotIntegration.findFirst({
      where: { tenantId: tenant.id, enabled: true },
      select: { evolutionInstanceName: true },
    })
    if (!integration) return chatbotJson({ success: true })

    const customer = await prisma.customer.findFirst({
      where: { tenantId: tenant.id, OR: [{ phone: digits }, { cedula: digits }] },
      select: { id: true, phone: true, cedula: true },
    })
    if (!customer || !isPrivacyClient(customer)) return chatbotJson({ success: true })
    const phone = String(customer.phone || '').replace(/\D/g, '')
    if (!phone) return chatbotJson({ success: true })

    const key = `${tenant.id}:${customer.id}`
    const now = Date.now()
    const last = recentSends.get(key)
    if (last && now - last < MIN_INTERVAL_MS) return chatbotJson({ success: true })
    recentSends.set(key, now)
    if (recentSends.size > 5000) {
      for (const [entryKey, sentAt] of recentSends) {
        if (now - sentAt > MIN_INTERVAL_MS) recentSends.delete(entryKey)
      }
    }

    const db = getChatbotDb()
    const notice = await db.chatbotPrivacyNotice.findUnique({
      where: { tenantId_customerId: { tenantId: tenant.id, customerId: customer.id } },
      select: { status: true },
    })

    let message: string | null = null
    if (notice?.status === 'ACCEPTED') {
      const link = await issuePrivacyEditLink({ tenantId: tenant.id, customerId: customer.id })
      if (link.ok) message = link.message
    } else if (notice?.status !== 'DECLINED') {
      const link = await issuePrivacyNoticeLink({
        tenantId: tenant.id,
        customerId: customer.id,
        preservePendingMessage: true,
      })
      if (link.ok) message = link.message
    }
    if (!message) return chatbotJson({ success: true })

    if (process.env.CHATBOT_SEND_ENABLED === 'true') {
      const zernioApiKey = (process.env.ZERNIO_API_KEY || '').trim()
      const zernioAccountId = (process.env.ZERNIO_ACCOUNT_ID || '').trim()
      const zernioConversationId =
        zernioApiKey && zernioAccountId
          ? await findZernioConversationIdByPhone(phone, {
              apiKey: zernioApiKey,
              accountId: zernioAccountId,
            }).catch(() => null)
          : null
      const sent = zernioConversationId
        ? await sendTextViaZernio({
            conversationId: zernioConversationId,
            text: message,
            apiKey: zernioApiKey,
            accountId: zernioAccountId,
          })
        : await sendTextViaEvolution({
            tenantId: tenant.id,
            instanceName: integration.evolutionInstanceName,
            phone,
            text: message,
          })
      if (!sent.ok) {
        console.error('No se pudo enviar el enlace de privacidad solicitado desde la web:', sent.error)
        recentSends.delete(key)
      }
    }
    return chatbotJson({ success: true })
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}
