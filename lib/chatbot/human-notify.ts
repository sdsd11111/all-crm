import { createHash } from 'node:crypto'
import { getChatbotDb } from './db'
import { sendTextViaEvolution, type EvolutionSendResult } from './evolution-send'

export type HumanNotifyMode = 'HUMAN' | 'PRIVACY_HOLD' | 'PRIVACY_DELETION' | 'ENROLLMENT'

export function buildHumanHandoffNotification(input: {
  tenantName: string
  mode: HumanNotifyMode
  customerName?: string | null
  customerPhone: string
  branchName?: string | null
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
    `📍 Sede: ${input.branchName?.trim() || 'Centro (Matriz)'}`,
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
  branchId?: string | null
  branchName?: string | null
  lastMessage?: string | null
  summary?: string | null
  phones: string[]
  /** Nombre de la persona de recepción por número (si corresponde a una persona registrada). */
  recipientNames?: Record<string, string | null>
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
    branchName: input.branchName,
    lastMessage: input.lastMessage,
    summary: input.summary,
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

    // Los avisos internos a recepción salen siempre por Evolution (instancia del gimnasio),
    // nunca por Zernio, para no mezclarlos con la conversación del bot.
    const sent: EvolutionSendResult = await send({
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
    try {
      await db.chatbotStaffNotice.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId ?? null,
          branchName: input.branchName?.trim() || 'Centro (Matriz)',
          staffName: input.recipientNames?.[targetPhone] ?? null,
          staffPhone: targetPhone,
          customerName: input.customerName ?? null,
          customerPhone: input.customerPhone,
          mode: input.mode,
          status: sent.ok ? 'SENT' : sent.uncertain ? 'UNCERTAIN' : 'FAILED',
          error: sent.ok ? null : sent.error ?? null,
          sentAt: new Date(),
        },
      })
    } catch (noticeError) {
      console.error('[chatbot-notify] No se pudo guardar el historial del aviso:', (noticeError as Error).message)
    }
  }
}

/**
 * Registra la respuesta de una persona de recepción a un aviso reciente (últimas 24 h)
 * y calcula cuánto tardó en contestar. Devuelve si se encontró un aviso pendiente.
 */
export async function recordStaffNoticeReply(input: {
  tenantId: string
  phone: string
  now?: Date
}): Promise<{ recorded: boolean }> {
  const digits = input.phone.replace(/\D/g, '')
  if (!digits) return { recorded: false }
  const db = getChatbotDb()
  const now = input.now ?? new Date()
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  const notice = await db.chatbotStaffNotice.findFirst({
    where: {
      tenantId: input.tenantId,
      staffPhone: digits,
      answeredAt: null,
      sentAt: { gte: since },
    },
    orderBy: { sentAt: 'desc' },
    select: { id: true, sentAt: true },
  })
  if (!notice) return { recorded: false }
  const responseSeconds = Math.max(0, Math.round((now.getTime() - notice.sentAt.getTime()) / 1000))
  await db.chatbotStaffNotice.update({
    where: { id: notice.id },
    data: { answeredAt: now, responseSeconds },
  })
  return { recorded: true }
}
