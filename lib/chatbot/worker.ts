import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { getChatbotDb } from './db'
import { CHATBOT_POLICY } from './config'
import { buildOfficialCatalog } from './catalog'
import { DEFAULT_CHATBOT_SETTINGS, validateChatbotSettings } from './settings'
import { validateGeneralInfo } from './general-info'
import { generateBotReply, type AiTurn, type BotAiContext, type BotAiResult } from './ai'
import { isResetCommand } from './classifier'
import { validateBotReply } from './guardrails'
import { hasActiveClubStateReadOnly, lookupCustomerReadOnly } from './club-bridge'
import type { BotToolContext } from './tools'
import {
  decodeAudioMarker,
  isAudioMarker,
  transcribeWhatsAppAudio,
  type GeminiTranscriptionResult,
} from './audio'
import { sendTextViaEvolution, type EvolutionSendResult } from './evolution-send'
import { sendPrivacyNoticeOnce } from './privacy-notice'

const RESET_REPLY = 'Listo, reiniciamos la conversación. ¿En qué puedo ayudarte?'

export type WorkerOptions = {
  now?: Date
  workerId?: string
  ai?: (context: BotAiContext) => Promise<BotAiResult>
  send?: (input: { tenantId: string; instanceName: string; phone: string; text: string }) => Promise<EvolutionSendResult>
  transcribeAudio?: (input: {
    tenantId: string
    instanceName: string
    messageId: string
    mimeType: string | null
  }) => Promise<GeminiTranscriptionResult>
}

export type WorkerResult = { processed: boolean; status: string }

export async function processNextDueBatch(options: WorkerOptions = {}): Promise<WorkerResult> {
  const now = options.now ?? new Date()
  const workerId = options.workerId ?? `worker-${process.pid}`
  const db = getChatbotDb()

  const candidate = await db.chatbotBatch.findFirst({
    where: { status: 'PENDING', dueAt: { lte: now } },
    orderBy: { dueAt: 'asc' },
  })
  if (!candidate) return { processed: false, status: 'idle' }

  const claim = await db.chatbotBatch.updateMany({
    where: { id: candidate.id, status: 'PENDING' },
    data: { status: 'PROCESSING', lockedAt: now, lockedBy: workerId },
  })
  if (claim.count === 0) return { processed: false, status: 'race' }

  const batch = await db.chatbotBatch.findUnique({ where: { id: candidate.id } })
  if (!batch) return { processed: true, status: 'missing_batch' }

  const drop = async (status: string): Promise<WorkerResult> => {
    await db.chatbotBatch.delete({ where: { id: batch.id } }).catch(() => null)
    return { processed: true, status }
  }

  const integration = await prisma.chatbotIntegration.findUnique({
    where: { evolutionInstanceName: batch.instanceName },
    select: {
      tenantId: true,
      enabled: true,
      textEnabled: true,
      audioEnabled: true,
      activationVersion: true,
    },
  })
  const rawParts = Array.isArray(batch.parts)
    ? (batch.parts as unknown[]).filter((part): part is string => typeof part === 'string')
    : []
  const hasAudioPart = rawParts.some(isAudioMarker)
  const channelAllowed = hasAudioPart ? Boolean(integration?.audioEnabled) : Boolean(integration?.textEnabled)
  if (
    !integration ||
    integration.tenantId !== batch.tenantId ||
    !integration.enabled ||
    !channelAllowed ||
    integration.activationVersion !== batch.activationVersion
  ) {
    return drop('cancelled_integration')
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: batch.tenantId },
    select: { id: true, name: true, isActive: true, currency: true },
  })
  if (!tenant || !tenant.isActive) return drop('cancelled_tenant')

  const conversationWhere = {
    tenantId_instanceName_conversationKey: {
      tenantId: batch.tenantId,
      instanceName: batch.instanceName,
      conversationKey: batch.conversationKey,
    },
  }
  const conversation = await db.chatbotConversation.findUnique({ where: conversationWhere })
  if (
    !conversation ||
    conversation.controlMode !== 'BOT' ||
    (conversation.expiresAt && conversation.expiresAt.getTime() <= now.getTime())
  ) {
    return drop('cancelled_conversation')
  }

  const phone = batch.remoteJid.replace(/@s\.whatsapp\.net$/i, '').replace(/[^0-9]/g, '')
  if (!phone) return drop('cancelled_recipient')

  // Revalidar justo antes de responder: si Club tomó el turno, el bot no responde.
  if (await hasActiveClubStateReadOnly(batch.tenantId, phone, now)) {
    return drop('cancelled_club_state')
  }

  const [branches, plans, settingsRow, customer] = await Promise.all([
    prisma.branch.findMany({
      where: { tenantId: batch.tenantId, isActive: true },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, code: true, isMain: true, isActive: true, address: true, phone: true },
    }),
    prisma.membershipPlan.findMany({
      where: { tenantId: batch.tenantId, isActive: true },
      orderBy: { price: 'asc' },
      select: { id: true, name: true, price: true, durationDays: true, isActive: true, branchId: true },
    }),
    db.chatbotSettings.findUnique({ where: { tenantId: batch.tenantId } }),
    lookupCustomerReadOnly(batch.tenantId, phone),
  ])

  const catalog = buildOfficialCatalog(plans, branches, tenant.currency || 'USD')
  let settings = DEFAULT_CHATBOT_SETTINGS
  let generalInfo = null
  if (settingsRow) {
    const parsed = validateChatbotSettings({ branches: settingsRow.branches })
    if (!parsed.ok) return drop('cancelled_invalid_settings')
    settings = parsed.value
    if (settingsRow.generalInfo) {
      const parsedGeneral = validateGeneralInfo(settingsRow.generalInfo)
      if (!parsedGeneral.ok) return drop('cancelled_invalid_general_info')
      generalInfo = parsedGeneral.value
    }
  }

  if (rawParts.length === 0) return drop('cancelled_empty_message')
  const audioParts = rawParts.filter(isAudioMarker)
  if (audioParts.length > 2) return drop('cancelled_too_many_audio')

  // Los audios se descargan y transcriben en el worker; nunca se guarda el audio.
  const transcribe =
    options.transcribeAudio ?? ((input) => transcribeWhatsAppAudio(input))
  let audioFailed = false
  const resolvedParts: string[] = []
  for (const part of rawParts) {
    if (!isAudioMarker(part)) {
      resolvedParts.push(part)
      continue
    }
    const marker = decodeAudioMarker(part)
    if (!marker) {
      audioFailed = true
      continue
    }
    try {
      const transcription = await transcribe({
        tenantId: batch.tenantId,
        instanceName: batch.instanceName,
        messageId: marker.messageId,
        mimeType: marker.mimeType,
      })
      if (transcription.ok && transcription.text.trim()) {
        resolvedParts.push(transcription.text.trim())
      } else {
        audioFailed = true
        const reason = transcription.ok ? 'transcripción vacía' : transcription.error
        console.error('No se pudo transcribir audio del chatbot:', reason)
      }
    } catch (error) {
      audioFailed = true
      console.error('No se pudo transcribir audio del chatbot:', (error as Error).message)
    }
  }
  const message = resolvedParts.join('\n').trim().slice(0, CHATBOT_POLICY.maxIncomingTextLength * 4)
  if (!message && !audioFailed) return drop('cancelled_empty_message')

  // Aviso de privacidad: solo a clientes existentes y una sola vez por cliente.
  if (customer) {
    try {
      await sendPrivacyNoticeOnce({
        tenantId: batch.tenantId,
        instanceName: batch.instanceName,
        conversationKey: batch.conversationKey,
        remoteJid: batch.remoteJid,
        phone,
        customerId: customer.id,
        send: options.send,
      })
    } catch (error) {
      console.error('No se pudo enviar aviso de privacidad del chatbot:', (error as Error).message)
    }
  }

  const history = Array.isArray(conversation.history) ? (conversation.history as unknown as AiTurn[]) : []
  const resetRequested = isResetCommand(message)
  const userHistoryContent = message || '[audio]'
  const ai = options.ai ?? generateBotReply
  // Solo se pasa al modelo contexto reciente y datos públicos a través de tools.
  // Nombre, teléfono, saldo y membresía se quedan en toolContext server-side.
  const toolContext: BotToolContext = {
    tenantId: batch.tenantId,
    now,
    catalog,
    settings,
    generalInfo,
    customer: customer
      ? {
          membershipActive: customer.membershipActive,
          membershipExpiry: customer.membershipExpiry,
          wallet: customer.wallet,
        }
      : null,
  }
  const context: BotAiContext = {
    tenantName: tenant.name,
    catalog,
    settings,
    toolContext,
    history: resetRequested
      ? []
      : history.filter((turn) => turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string'),
    message,
  }

  let result: BotAiResult
  if (!message && audioFailed) {
    result = {
      reply: 'No pude escuchar tu audio. Te derivamos con recepción para ayudarte.',
      handoff: true,
      controlMode: 'HUMAN',
      serverAuthored: true,
    }
  } else if (resetRequested) {
    result = { reply: RESET_REPLY, handoff: false, reset: true, serverAuthored: true }
  } else {
    try {
      const raw = await ai(context)
      result = validateBotReply(raw, context)
    } catch (error) {
      console.error('Error generando respuesta del chatbot:', (error as Error).message)
      await db.chatbotBatch.update({ where: { id: batch.id }, data: { status: 'FAILED' } })
      return { processed: true, status: 'ai_error' }
    }
  }

  const idempotencyKey = createHash('sha256').update(`chatbot-outbox:${batch.id}`).digest('hex')
  let outbox = await db.chatbotOutbox.findUnique({ where: { idempotencyKey } })
  if (!outbox) {
    try {
      outbox = await db.chatbotOutbox.create({
        data: {
          tenantId: batch.tenantId,
          instanceName: batch.instanceName,
          conversationKey: batch.conversationKey,
          remoteJid: batch.remoteJid,
          text: result.reply,
          status: 'PENDING',
          idempotencyKey,
        },
      })
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') {
        outbox = await db.chatbotOutbox.findUnique({ where: { idempotencyKey } })
      } else {
        throw error
      }
    }
  }

  let status = 'queued_outbox'
  // Envío real solo con interruptor explícito; por defecto queda en outbox para conciliación.
  if (outbox && outbox.status === 'PENDING' && process.env.CHATBOT_SEND_ENABLED === 'true') {
    const send = options.send ?? sendTextViaEvolution
    const sent = await send({
      tenantId: batch.tenantId,
      instanceName: batch.instanceName,
      phone,
      text: result.reply,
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
      status = 'sent'
    } else {
      const outboxStatus = sent.uncertain ? 'UNCERTAIN' : 'FAILED'
      await db.chatbotOutbox.update({
        where: { id: outbox.id },
        data: {
          status: outboxStatus,
          attempts: { increment: 1 },
          lastError: sent.error ?? null,
        },
      })
      status = outboxStatus.toLowerCase()
    }
  }

  const resetApplied = resetRequested || result.reset === true
  const handoffMode =
    !resetApplied && result.handoff ? result.controlMode ?? 'HUMAN' : null
  const privacyHold = handoffMode === 'PRIVACY_HOLD'
  const nextHistory = resetApplied || privacyHold
    ? []
    : [
        ...history,
        { role: 'user' as const, content: userHistoryContent },
        { role: 'assistant' as const, content: result.reply },
      ].slice(-12)
  const conversationUpdate = privacyHold
    ? {
        history: nextHistory,
        controlMode: 'PRIVACY_HOLD',
        sessionVersion: { increment: 1 },
        lastCommercialInboundAt: null,
        expiresAt: null,
      }
    : {
        history: nextHistory,
        ...(handoffMode ? { controlMode: handoffMode } : {}),
      }

  const conversationScope = {
    tenantId: batch.tenantId,
    instanceName: batch.instanceName,
    conversationKey: batch.conversationKey,
  }

  if (resetApplied) {
    // /reset borra la conversación de ese número en la base:
    // - elimina ChatbotConversation (historial, control y vencimiento),
    // - elimina lotes y salidas anteriores,
    // - limpia el texto de eventos de entrada conservando solo la clave técnica de deduplicación.
    await db.$transaction([
      db.chatbotConversation.deleteMany({ where: conversationScope }),
      db.chatbotInboundEvent.updateMany({
        // Se conservan intactas las entradas de privacidad/humano como evidencia de recepción.
        where: { ...conversationScope, route: 'bot' },
        data: { text: null, status: 'PROCESSED', processedAt: now },
      }),
      db.chatbotOutbox.deleteMany({
        where: {
          ...conversationScope,
          ...(outbox ? { id: { not: outbox.id } } : {}),
        },
      }),
      db.chatbotBatch.deleteMany({ where: conversationScope }),
    ])
  } else {
    await db.$transaction([
      db.chatbotConversation.update({
        where: conversationWhere,
        data: conversationUpdate,
      }),
      db.chatbotInboundEvent.updateMany({
        where: { ...conversationScope, status: 'QUEUED' },
        data: { status: 'PROCESSED', processedAt: now },
      }),
      db.chatbotBatch.delete({ where: { id: batch.id } }),
    ])
  }

  return { processed: true, status }
}

export async function processDueBatches(limit = 10, options: WorkerOptions = {}) {
  const results: WorkerResult[] = []
  for (let i = 0; i < limit; i++) {
    const result = await processNextDueBatch(options)
    if (!result.processed) break
    results.push(result)
  }
  return results
}
