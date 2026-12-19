import { createHash, randomBytes } from 'node:crypto'
import { getChatbotDb } from './db'
import { sendTextViaEvolution, type EvolutionSendResult } from './evolution-send'

export type PrivacyNoticeSendStatus = 'skipped' | 'already_sent' | 'queued' | 'sent' | 'failed' | 'uncertain'

export type PrivacyNoticeSendResult = {
  status: PrivacyNoticeSendStatus
}

export function hashPrivacyToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function resolvePrivacyPortalUrl(env: Record<string, string | undefined> = process.env): string | null {
  const raw = (env.CHATBOT_PRIVACY_PORTAL_URL || '').trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.username || url.password || url.hash) return null
    if (url.protocol === 'https:') return url.toString()
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)) return url.toString()
    return null
  } catch {
    return null
  }
}

export function buildPrivacyNoticeUrl(baseUrl: string, token: string): string {
  const url = new URL(baseUrl)
  url.searchParams.set('t', token)
  return url.toString()
}

export function buildPrivacyNoticeMessage(url: string): string {
  return `Para continuar, revisa y acepta o rechaza nuestro aviso de privacidad aquí: ${url}`
}

export async function sendPrivacyNoticeOnce(input: {
  tenantId: string
  instanceName: string
  conversationKey: string
  remoteJid: string
  phone: string
  customerId: string
  send?: (input: { tenantId: string; instanceName: string; phone: string; text: string }) => Promise<EvolutionSendResult>
  env?: Record<string, string | undefined>
}): Promise<PrivacyNoticeSendResult> {
  const env = input.env ?? process.env
  const baseUrl = resolvePrivacyPortalUrl(env)
  if (!baseUrl) return { status: 'skipped' }

  const db = getChatbotDb()
  const existing = await db.chatbotPrivacyNotice.findUnique({
    where: { tenantId_customerId: { tenantId: input.tenantId, customerId: input.customerId } },
    select: { id: true },
  })
  if (existing) return { status: 'already_sent' }

  const token = randomBytes(32).toString('base64url')
  const url = buildPrivacyNoticeUrl(baseUrl, token)
  const message = buildPrivacyNoticeMessage(url)
  const idempotencyKey = createHash('sha256')
    .update(`chatbot-privacy-notice:${input.tenantId}:${input.customerId}`)
    .digest('hex')

  let outbox: { id: string; status: string }
  try {
    outbox = await db.$transaction(async (tx) => {
      await tx.chatbotPrivacyNotice.create({
        data: {
          tenantId: input.tenantId,
          customerId: input.customerId,
          tokenHash: hashPrivacyToken(token),
        },
      })
      return tx.chatbotOutbox.create({
        data: {
          tenantId: input.tenantId,
          instanceName: input.instanceName,
          conversationKey: input.conversationKey,
          remoteJid: input.remoteJid,
          text: message,
          status: 'PENDING',
          idempotencyKey,
        },
        select: { id: true, status: true },
      })
    })
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') return { status: 'already_sent' }
    throw error
  }

  if (outbox.status !== 'PENDING' || env.CHATBOT_SEND_ENABLED !== 'true') {
    return { status: 'queued' }
  }

  const send = input.send ?? sendTextViaEvolution
  const sent = await send({
    tenantId: input.tenantId,
    instanceName: input.instanceName,
    phone: input.phone,
    text: message,
  })
  if (sent.ok) {
    await db.chatbotOutbox.update({
      where: { id: outbox.id },
      data: {
        status: 'SENT',
        evolutionMessageId: sent.messageId ?? null,
        attempts: { increment: 1 },
        lastError: null,
      },
    })
    return { status: 'sent' }
  }

  const outboxStatus = sent.uncertain ? 'UNCERTAIN' : 'FAILED'
  await db.chatbotOutbox.update({
    where: { id: outbox.id },
    data: {
      status: outboxStatus,
      attempts: { increment: 1 },
      lastError: sent.error ?? null,
    },
  })
  return { status: sent.uncertain ? 'uncertain' : 'failed' }
}
