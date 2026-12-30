import { prisma } from '@/lib/prisma'
import { getChatbotDb } from './db'
import { resolvePrivacyPortalUrl } from './privacy-notice'

export type LandingEraseStatus =
  | 'erased'
  | 'skipped_not_configured'
  | 'failed'

export type PrivacyErasureResult = {
  chatbotNoticeDeleted: number
  conversationAnonymized: boolean
  inboundTextsCleared: number
  outboxDeleted: number
  incidentLogsDeleted: number
  landingStatus: LandingEraseStatus
  landingDeleted: number
}

type EraseConversationScope = {
  tenantId: string
  instanceName: string
  conversationKey: string
}

export async function eraseLandingPrivacyResponses(input: {
  tenantId: string
  customerId: string
  env?: Record<string, string | undefined>
  fetchImpl?: typeof fetch
}): Promise<{ status: LandingEraseStatus; deleted: number }> {
  const env = input.env ?? process.env
  const portalUrl = resolvePrivacyPortalUrl(env)
  const secret = (env.CHATBOT_PRIVACY_ERASE_SECRET || '').trim()
  if (!portalUrl || secret.length < 32) {
    return { status: 'skipped_not_configured', deleted: 0 }
  }
  try {
    const origin = new URL(portalUrl).origin
    const target = new URL('/api/privacy-portal', origin)
    const fetchImpl = input.fetchImpl ?? fetch
    const response = await fetchImpl(target, {
      method: 'DELETE',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${secret}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ tenantId: input.tenantId, customerId: input.customerId }),
    })
    const data = (await response.json().catch(() => null)) as { success?: unknown; deleted?: unknown } | null
    if (!response.ok || data?.success !== true) {
      return { status: 'failed', deleted: 0 }
    }
    const deleted = typeof data.deleted === 'number' && Number.isFinite(data.deleted) ? data.deleted : 0
    return { status: 'erased', deleted }
  } catch {
    return { status: 'failed', deleted: 0 }
  }
}

/**
 * Fase 3B: elimina los datos de privacidad del cliente tras confirmar la baja.
 * - Chatbot: borra aviso/consentimiento, outbox, textos de entradas; anonimiza la conversación (queda en PRIVACY_HOLD).
 * - Landing: solicita borrar sus constancias por endpoint interno autenticado.
 * - Club/fidelización: NO se toca. Se conservan Customer (nombre, cédula, teléfono), membresía, billetera,
 *   evaluaciones, QR y demás datos de fidelización para que el socio pueda seguir usándolos sin volver a registrarse.
 */
export async function executePrivacyErasure(input: {
  tenantId: string
  customerId: string
  conversationScope: EraseConversationScope
  now?: Date
  env?: Record<string, string | undefined>
  fetchImpl?: typeof fetch
}): Promise<PrivacyErasureResult> {
  const now = input.now ?? new Date()
  const db = getChatbotDb()

  const customer = await prisma.customer.findFirst({
    where: { id: input.customerId, tenantId: input.tenantId },
    select: { id: true },
  })
  if (!customer) {
    throw new Error('Cliente no encontrado para eliminación')
  }

  const noticeDeleted = await db.chatbotPrivacyNotice.deleteMany({
    where: { tenantId: input.tenantId, customerId: input.customerId },
  })

  const conversationUpdate = await db.chatbotConversation.updateMany({
    where: input.conversationScope,
    data: {
      controlMode: 'PRIVACY_HOLD',
      history: [],
      lastCommercialInboundAt: null,
      expiresAt: null,
      sessionVersion: { increment: 1 },
      remoteJid: `deleted:${input.conversationScope.conversationKey.slice(0, 40)}`,
    },
  })
  const inboundCleared = await db.chatbotInboundEvent.updateMany({
    where: input.conversationScope,
    data: { text: null, status: 'PROCESSED', processedAt: now },
  })
  const outboxDeleted = await db.chatbotOutbox.deleteMany({
    where: input.conversationScope,
  })
  const incidentLogsDeleted = await db.chatbotIncidentLog.deleteMany({
    where: input.conversationScope,
  })

  const landing = await eraseLandingPrivacyResponses({
    tenantId: input.tenantId,
    customerId: input.customerId,
    env: input.env,
    fetchImpl: input.fetchImpl,
  })

  return {
    chatbotNoticeDeleted: noticeDeleted.count,
    conversationAnonymized: conversationUpdate.count > 0,
    inboundTextsCleared: inboundCleared.count,
    outboxDeleted: outboxDeleted.count,
    incidentLogsDeleted: incidentLogsDeleted.count,
    landingStatus: landing.status,
    landingDeleted: landing.deleted,
  }
}
