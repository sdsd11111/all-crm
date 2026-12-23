import { prisma } from '@/lib/prisma'
import { getChatbotDb } from './db'
import { resolvePrivacyPortalUrl } from './privacy-notice'

export const ANONYMIZED_CUSTOMER_NAME = 'Cliente eliminado'

export type LandingEraseStatus =
  | 'erased'
  | 'skipped_not_configured'
  | 'failed'

export type PrivacyErasureResult = {
  customerAnonymized: boolean
  walletTransactionsScrubbed: number
  evaluationsAnonymized: number
  qrTokensDeleted: number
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
 * Fase 3B: elimina/anonimiza los datos personales del cliente tras confirmar la baja.
 * - Chatbot: borra aviso/consentimiento, outbox, textos de entradas; anonimiza la conversación (queda en PRIVACY_HOLD).
 * - ALLCRM: anonimiza Customer (nombre/teléfono/cédula), limpia comentarios de evaluaciones y descripciones de billetera;
 *   conserva pagos/movimientos contables vinculados al registro ya anónimo.
 * - Landing: solicita borrar sus constancias por endpoint interno autenticado.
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
    select: {
      id: true,
      phone: true,
      wallets: { select: { id: true } },
    },
  })
  if (!customer) {
    throw new Error('Cliente no encontrado para eliminación')
  }
  const originalPhone = String(customer.phone || '')
  const walletIds = customer.wallets.map((wallet) => wallet.id)

  const mainResult = await prisma.$transaction(async (tx) => {
    const scrubbed = walletIds.length
      ? await tx.walletTransaction.updateMany({
          where: { tenantId: input.tenantId, walletId: { in: walletIds } },
          data: { description: 'Movimiento de billetera de cliente eliminado' },
        })
      : { count: 0 }
    const evaluations = await tx.evaluation.updateMany({
      where: { tenantId: input.tenantId, customerId: input.customerId },
      data: { comment: null },
    })
    const qrTokens = originalPhone
      ? await tx.qrToken.deleteMany({
          where: { tenantId: input.tenantId, token: { contains: originalPhone } },
        })
      : { count: 0 }
    const anonymized = await tx.customer.updateMany({
      where: { id: input.customerId, tenantId: input.tenantId },
      data: {
        name: ANONYMIZED_CUSTOMER_NAME,
        phone: `deleted:${input.customerId}`,
        cedula: null,
        isLead: false,
        leadSource: null,
        membershipActive: false,
        membershipExpiry: null,
      },
    })
    return {
      customerAnonymized: anonymized.count > 0,
      walletTransactionsScrubbed: scrubbed.count,
      evaluationsAnonymized: evaluations.count,
      qrTokensDeleted: qrTokens.count,
    }
  })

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
    ...mainResult,
    chatbotNoticeDeleted: noticeDeleted.count,
    conversationAnonymized: conversationUpdate.count > 0,
    inboundTextsCleared: inboundCleared.count,
    outboxDeleted: outboxDeleted.count,
    incidentLogsDeleted: incidentLogsDeleted.count,
    landingStatus: landing.status,
    landingDeleted: landing.deleted,
  }
}
