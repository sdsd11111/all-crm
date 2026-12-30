import { createHash } from 'node:crypto'
import { getChatbotDb } from './db'
import { sendTextViaEvolution, type EvolutionSendResult } from './evolution-send'
import { findZernioConversationIdByPhone, sendTextViaZernio } from './zernio'

export type HumanNotifyMode = 'HUMAN' | 'PRIVACY_HOLD' | 'PRIVACY_DELETION' | 'ENROLLMENT'

export function buildHumanHandoffNotification(input: {
  tenantName: string
  mode: HumanNotifyMode
  customerName?: string | null
  customerPhone: string
  lastMessage?: string | null
  summary?: string | null
}): string {
  const title =
    input.mode === 'PRIVACY_DELETION'
      ? 'Baja de privacidad solicitada'
      : input.mode === 'PRIVACY_HOLD'
        ? 'Solicitud de privacidad'
        : input.mode === 'ENROLLMENT'
          ? 'Pre-inscripción registrada'
          : 'Atención humana solicitada'
  const lines = [
    `🔔 Aviso para recepción · ${title}`,
    '',
    `🏋️ ${input.tenantName}`,
    `👤 Cliente: ${input.customerName || 'Cliente'}`,
    `📱 Número: +${input.customerPhone}`,
  ]
  if (input.mode === 'PRIVACY_DELETION') {
    lines.push(
      '',
      '⚠️ El cliente confirmó que quiere eliminar todos sus datos de privacidad: fotos, videos, imagen y demás usos.',
      'El asistente ya borró su consentimiento de privacidad y el historial del chat.',
      'Se conservan su nombre, cédula, teléfono y datos de fidelización.'
    )
  } else if (input.mode === 'HUMAN' || input.mode === 'ENROLLMENT') {
    const summary = input.summary
      ?.replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (summary) {
      lines.push('', '📝 Resumen de la conversación:', summary.slice(0, 1200))
    } else {
      const lastMessage = input.lastMessage?.replace(/\s+/g, ' ').trim()
      if (lastMessage) {
        lines.push('', `💬 Último mensaje del cliente: ${lastMessage.slice(0, 600)}`)
      }
    }
  }
  lines.push(
    '',
    input.mode === 'PRIVACY_DELETION'
      ? 'Revisa y gestiona el borrado de fotos y demás registros con recepción.'
      : 'Revisa la conversación en el WhatsApp del gimnasio.'
  )
  return lines.join('\n')
}

export async function notifyHumanHandoff(input: {
  tenantId: string
  instanceName: string
  conversationKey: string
  customerName?: string | null
  customerPhone: string
  tenantName: string
  mode: HumanNotifyMode
  lastMessage?: string | null
  summary?: string | null
  phones: string[]
  idempotencySeed: string
  send?: (input: { tenantId: string; instanceName: string; phone: string; text: string }) => Promise<EvolutionSendResult>
  env?: Record<string, string | undefined>
}): Promise<void> {
  if (!input.phones.length) return
  const db = getChatbotDb()
  const env = input.env ?? process.env
  const text = buildHumanHandoffNotification({
    tenantName: input.tenantName,
    mode: input.mode,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    lastMessage: input.lastMessage,
    summary: input.summary,
  })
  const send = input.send ?? sendTextViaEvolution
  const apiKey = (env.ZERNIO_API_KEY || '').trim()
  const accountId = (env.ZERNIO_ACCOUNT_ID || '').trim()

  for (const targetPhone of input.phones) {
    const idempotencyKey = createHash('sha256')
      .update(`${input.idempotencySeed}:${targetPhone}`)
      .digest('hex')
    let outbox: { id: string; status: string } | null = await db.chatbotOutbox.findUnique({
      where: { idempotencyKey },
      select: { id: true, status: true },
    })
    if (!outbox) {
      try {
        outbox = await db.chatbotOutbox.create({
          data: {
            tenantId: input.tenantId,
            instanceName: input.instanceName,
            conversationKey: input.conversationKey,
            remoteJid: `${targetPhone}@s.whatsapp.net`,
            text,
            status: 'PENDING',
            idempotencyKey,
          },
          select: { id: true, status: true },
        })
      } catch (error) {
        if ((error as { code?: string })?.code === 'P2002') {
          outbox = await db.chatbotOutbox.findUnique({
            where: { idempotencyKey },
            select: { id: true, status: true },
          })
        } else {
          throw error
        }
      }
    }
    if (!outbox || outbox.status !== 'PENDING') continue
    if (env.CHATBOT_SEND_ENABLED !== 'true') continue

    let sent: EvolutionSendResult | null = null
    // En producción el canal activo puede ser Zernio (WhatsApp oficial): intenta por la conversación
    // existente del número interno antes de caer a Evolution.
    if (!input.send && apiKey && accountId) {
      const conversationId = await findZernioConversationIdByPhone(targetPhone, { apiKey, accountId }).catch(() => null)
      if (conversationId) {
        const zernioSent = await sendTextViaZernio({ conversationId, text, apiKey, accountId })
        if (zernioSent.ok) {
          sent = zernioSent
        } else {
          console.error('[chatbot-notify] Zernio no pudo enviar el aviso interno:', zernioSent.error)
        }
      }
    }
    if (!sent) {
      sent = await send({
        tenantId: input.tenantId,
        instanceName: input.instanceName,
        phone: targetPhone,
        text,
      })
    }
    await db.chatbotOutbox.update({
      where: { id: outbox.id },
      data: sent.ok
        ? {
            status: 'SENT',
            evolutionMessageId: sent.messageId ?? null,
            attempts: { increment: 1 },
            lastError: null,
          }
        : {
            status: sent.uncertain ? 'UNCERTAIN' : 'FAILED',
            attempts: { increment: 1 },
            lastError: sent.error ?? null,
          },
    })
  }
}
