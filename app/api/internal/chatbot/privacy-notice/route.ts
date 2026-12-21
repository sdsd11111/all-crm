import { prisma } from '@/lib/prisma'
import { authenticateChatbotRequest } from '@/lib/chatbot/auth'
import { getChatbotDb } from '@/lib/chatbot/db'
import { ChatbotHttpError } from '@/lib/chatbot/errors'
import { chatbotErrorResponse, chatbotJson } from '@/lib/chatbot/http'
import {
  applyPrivacyDecision,
  hashPrivacyToken,
  type PrivacyDecision,
} from '@/lib/chatbot/privacy-notice'

export const dynamic = 'force-dynamic'

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/
const DECISIONS = new Set<PrivacyDecision>(['ACCEPTED', 'DECLINED'])

export async function GET(req: Request) {
  try {
    const { tenant } = await authenticateChatbotRequest(req)
    const token = new URL(req.url).searchParams.get('t')?.trim() || ''
    if (!TOKEN_PATTERN.test(token)) {
      throw new ChatbotHttpError(400, 'Enlace de privacidad inválido')
    }

    const db = getChatbotDb()
    const record = await db.chatbotPrivacyNotice.findUnique({
      where: { tokenHash: hashPrivacyToken(token) },
      select: { tenantId: true, customerId: true, sentAt: true },
    })
    if (!record || record.tenantId !== tenant.id) {
      throw new ChatbotHttpError(404, 'Enlace de privacidad inválido o no disponible')
    }

    const customer = await prisma.customer.findFirst({
      where: { id: record.customerId, tenantId: tenant.id },
      select: { id: true, name: true, phone: true },
    })
    if (!customer) {
      throw new ChatbotHttpError(404, 'Enlace de privacidad inválido o no disponible')
    }

    return chatbotJson({
      success: true,
      tenant: { id: tenant.id, name: tenant.name },
      customer: { id: customer.id, name: customer.name, phone: customer.phone },
      noticeSentAt: record.sentAt,
    })
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}

// Aviso a ALLCRM desde la landing cuando el cliente acepta o rechaza en la página.
export async function POST(req: Request) {
  try {
    const { tenant } = await authenticateChatbotRequest(req)
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ChatbotHttpError(400, 'Solicitud inválida')
    }
    const input = body as Record<string, unknown>
    const token = typeof input.token === 'string' ? input.token.trim() : ''
    if (!TOKEN_PATTERN.test(token)) {
      throw new ChatbotHttpError(400, 'Enlace de privacidad inválido')
    }
    const decision = typeof input.decision === 'string' ? input.decision.trim().toUpperCase() : ''
    if (!DECISIONS.has(decision as PrivacyDecision)) {
      throw new ChatbotHttpError(400, 'Decisión de privacidad inválida')
    }
    const noticeVersion =
      typeof input.noticeVersion === 'number' && Number.isInteger(input.noticeVersion) && input.noticeVersion > 0
        ? input.noticeVersion
        : null

    const result = await applyPrivacyDecision({
      tenantId: tenant.id,
      token,
      decision: decision as PrivacyDecision,
      noticeVersion,
    })
    return chatbotJson({ success: true, ...result })
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}
