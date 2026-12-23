import { createHash } from 'node:crypto'
import { getChatbotDb } from './db'
import { sendTextViaEvolution, type EvolutionSendResult } from './evolution-send'

export function buildHumanHandoffNotification(input: {
  tenantName: string
  mode: 'HUMAN' | 'PRIVACY_HOLD'
  customerName?: string | null
  customerPhone: string
  lastMessage?: string | null
  summary?: string | null
  lastAssistantReply?: string | null
}): string {
  const title = input.mode === 'PRIVACY_HOLD' ? 'Solicitud de privacidad' : 'Atención humana solicitada'
  const lines = [
    `🔔 Aviso para recepción · ${title}`,
    '',
    `🏋️ ${input.tenantName}`,
    `👤 Cliente: ${input.customerName || 'Cliente'}`,
    `📱 Número: +${input.customerPhone}`,
  ]
  if (input.mode === 'HUMAN') {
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
    const lastReply = input.lastAssistantReply?.replace(/\s+/g, ' ').trim()
    if (lastReply) {
      lines.push('', `🤖 Última respuesta del bot: ${lastReply.slice(0, 350)}`)
    }
  }
  lines.push('', 'Revisa la conversación en el WhatsApp del gimnasio.')
  return lines.join('\n')
}

export async function notifyHumanHandoff(input: {
  tenantId: string
  instanceName: string
  conversationKey: string
  customerName?: string | null
  customerPhone: string
  tenantName: string
  mode: 'HUMAN' | 'PRIVACY_HOLD'
  lastMessage?: string | null
  summary?: string | null
  lastAssistantReply?: string | null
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
    lastAssistantReply: input.lastAssistantReply,
  })
  const send = input.send ?? sendTextViaEvolution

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

    const sent = await send({
      tenantId: input.tenantId,
      instanceName: input.instanceName,
      phone: targetPhone,
      text,
    })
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
