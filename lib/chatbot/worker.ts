import { createHash } from 'node:crypto'
import { Prisma as ChatbotPrisma } from '@/lib/generated/chatbot-client'
import { prisma } from '@/lib/prisma'
import { getChatbotDb } from './db'
import { CHATBOT_POLICY } from './config'
import { buildOfficialCatalog } from './catalog'
import { DEFAULT_CHATBOT_SETTINGS, validateChatbotSettings } from './settings'
import { validateGeneralInfo } from './general-info'
import { generateBotReply, type AiTurn, type BotAiContext, type BotAiResult } from './ai'
import { isResetCommand } from './classifier'
import { normalizeWhatsAppFormatting, validateBotReply } from './guardrails'
import { hasActiveClubStateReadOnly, lookupCustomerReadOnly } from './club-bridge'
import { buildActivePromotionsAnnouncement, type BotToolContext } from './tools'
import { notifyHumanHandoff } from './human-notify'
import {
  decodeAudioMarker,
  isAudioMarker,
  transcribeWhatsAppAudio,
  type GeminiTranscriptionResult,
} from './audio'
import { sendTextViaEvolution, type EvolutionSendResult } from './evolution-send'
import {
  PRIVACY_DECLINED_REPLY,
  PRIVACY_DELETE_CANCELLED_REPLY,
  PRIVACY_DELETE_CONFIRM_PROMPT,
  PRIVACY_DELETE_REGISTERED_REPLY,
  classifyPrivacyConfirmation,
  isPrivacyClient,
  isPrivacyDeletionRequest,
  issuePrivacyNoticeLink,
  recordPrivacyWithdrawalAudit,
  storePendingPrivacyMessage,
  withdrawPrivacyConsent,
} from './privacy-notice'
import { executePrivacyErasure, type PrivacyErasureResult } from './privacy-erasure'
import {
  generateConversationSummary,
  parseConversationSummary,
  type ConversationSummary,
} from './summary'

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
  summarize?: typeof generateConversationSummary
}

export type WorkerResult = { processed: boolean; status: string }

function normalizePromotionText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Avisa las promociones vigentes una sola vez, en la primera respuesta de la conversación.
 * Si la respuesta ya incluye todos los títulos (p. ej. porque el usuario preguntó promociones),
 * no se duplica.
 */
export function appendPromotionAnnouncementToFirstReply(
  reply: string,
  announcement: { text: string; titles: string[] } | null
): string {
  if (!announcement) return reply
  const replyNorm = normalizePromotionText(reply)
  const alreadyIncluded = announcement.titles.every((title) =>
    replyNorm.includes(normalizePromotionText(title))
  )
  if (alreadyIncluded) return reply
  const maxBase = Math.max(0, 4000 - announcement.text.length - 2)
  const base = reply.length > maxBase ? reply.slice(0, maxBase).trimEnd() : reply
  return base ? `${base}\n\n${announcement.text}` : announcement.text
}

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
  const workerManagedMode =
    conversation?.controlMode === 'PRIVACY_PENDING' || conversation?.controlMode === 'PRIVACY_CONFIRM'
  if (
    !conversation ||
    (conversation.controlMode !== 'BOT' && !workerManagedMode) ||
    (conversation.controlMode === 'BOT' && conversation.expiresAt && conversation.expiresAt.getTime() <= now.getTime())
  ) {
    return drop('cancelled_conversation')
  }

  const storedSummary = parseConversationSummary(conversation.summary)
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
    const parsed = validateChatbotSettings({
      branches: settingsRow.branches,
      humanNotifyPhones: settingsRow.humanNotifyPhones ?? undefined,
    })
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

  // Privacidad: solo los clientes existentes con cédula requieren aceptación previa.
  // Los leads (nombre + teléfono, sin cédula) se atienden normal.
  const clientWithCedula = isPrivacyClient(customer)
  let consentStatus: string | null = null
  let manualResult: BotAiResult | null = null
  let acceptedResetToBot = false

  if (customer && clientWithCedula) {
    const notice = await db.chatbotPrivacyNotice.findUnique({
      where: { tenantId_customerId: { tenantId: batch.tenantId, customerId: customer.id } },
      select: { status: true, noticeVersion: true, respondedAt: true },
    })
    consentStatus = notice?.status ?? null

    if (conversation.controlMode === 'PRIVACY_CONFIRM') {
      const decision = classifyPrivacyConfirmation(message)
      if (decision === 'CONFIRM') {
        await withdrawPrivacyConsent(batch.tenantId, customer.id, now)
        let erasureSummary: PrivacyErasureResult | null = null
        try {
          erasureSummary = await executePrivacyErasure({
            tenantId: batch.tenantId,
            customerId: customer.id,
            conversationScope: {
              tenantId: batch.tenantId,
              instanceName: batch.instanceName,
              conversationKey: batch.conversationKey,
            },
            now,
            env: process.env,
          })
        } catch (erasureError) {
          console.error('No se pudo completar la eliminación de privacidad:', (erasureError as Error).message)
        }
        try {
          await recordPrivacyWithdrawalAudit({
            tenantId: batch.tenantId,
            customerId: customer.id,
            noticeVersion: notice?.noticeVersion ?? null,
            now,
            erasure: erasureSummary ? { ...erasureSummary } : null,
          })
        } catch (auditError) {
          console.error('No se pudo auditar la baja de privacidad:', (auditError as Error).message)
        }
        manualResult = {
          reply: PRIVACY_DELETE_REGISTERED_REPLY,
          handoff: true,
          controlMode: 'PRIVACY_HOLD',
          serverAuthored: true,
        }
      } else if (decision === 'CANCEL') {
        manualResult = {
          reply: PRIVACY_DELETE_CANCELLED_REPLY,
          handoff: true,
          controlMode: 'BOT',
          serverAuthored: true,
        }
      } else {
        manualResult = {
          reply: PRIVACY_DELETE_CONFIRM_PROMPT,
          handoff: true,
          controlMode: 'PRIVACY_CONFIRM',
          serverAuthored: true,
        }
      }
    } else if (consentStatus === 'DECLINED') {
      manualResult = {
        reply: PRIVACY_DECLINED_REPLY,
        handoff: true,
        controlMode: 'HUMAN',
        serverAuthored: true,
      }
    } else if (consentStatus !== 'ACCEPTED') {
      // Sin registro, PENDING o WITHDRAWN: no se responde con IA; se emite/reemite el enlace.
      const link = await issuePrivacyNoticeLink({ tenantId: batch.tenantId, customerId: customer.id })
      if (!link.ok) {
        if (link.reason === 'accepted') {
          acceptedResetToBot = true
        } else if (link.reason === 'declined') {
          manualResult = {
            reply: PRIVACY_DECLINED_REPLY,
            handoff: true,
            controlMode: 'HUMAN',
            serverAuthored: true,
          }
        } else {
          manualResult = {
            reply: 'No puedo enviarte el enlace de privacidad en este momento. Te derivamos con recepción para ayudarte.',
            handoff: true,
            controlMode: 'HUMAN',
            serverAuthored: true,
          }
        }
      } else {
        const resetNow = isResetCommand(message)
        if (message && !resetNow) {
          try {
            await storePendingPrivacyMessage(batch.tenantId, customer.id, message, now)
          } catch (pendingError) {
            console.error('No se pudo guardar el mensaje pendiente de privacidad:', (pendingError as Error).message)
          }
        }
        manualResult = {
          reply: link.message,
          handoff: true,
          controlMode: 'PRIVACY_PENDING',
          serverAuthored: true,
        }
      }
    } else if (conversation.controlMode === 'PRIVACY_PENDING') {
      // Aceptó en la página mientras el lote estaba en cola: continúa normal.
      acceptedResetToBot = true
    } else if (isPrivacyDeletionRequest(message)) {
      // Salvaguarda: si ya aceptó y pide borrar/dejar de usar sus datos, preguntar
      // confirmación aunque el modelo haya intentado derivar a recepción.
      manualResult = {
        reply: PRIVACY_DELETE_CONFIRM_PROMPT,
        handoff: true,
        controlMode: 'PRIVACY_CONFIRM',
        serverAuthored: true,
      }
    }
  } else if (conversation.controlMode === 'PRIVACY_CONFIRM') {
    acceptedResetToBot = true
  }

  const history = Array.isArray(conversation.history) ? (conversation.history as unknown as AiTurn[]) : []
  const resetRequested = isResetCommand(message)
  const cleanHistory = resetRequested
    ? []
    : history.filter(
        (turn) => turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string'
      )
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
    privacyConsentStatus: consentStatus,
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
    history: cleanHistory,
    summary: resetRequested ? null : storedSummary,
    message,
  }

  let result: BotAiResult
  if (manualResult) {
    result = manualResult
  } else if (!message && audioFailed) {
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

  // Promociones informativas: se anuncian una sola vez al iniciar la conversación.
  const isFirstConversationTurn =
    history.length === 0 && !resetRequested && !result.handoff && !result.controlMode && !result.reset
  if (isFirstConversationTurn) {
    const announcement = buildActivePromotionsAnnouncement(toolContext)
    const withPromotion = appendPromotionAnnouncementToFirstReply(result.reply, announcement)
    if (withPromotion !== result.reply) {
      result = { ...result, reply: withPromotion }
    }
  }

  // Último filtro antes de guardar/enviar: texto plano sin asteriscos ni Markdown.
  result = { ...result, reply: normalizeWhatsAppFormatting(result.reply) }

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

  const resetApplied = !manualResult && (resetRequested || result.reset === true)
  const handoffMode =
    !resetApplied && result.handoff ? result.controlMode ?? 'HUMAN' : null
  const privacyLocked = handoffMode === 'PRIVACY_HOLD' || handoffMode === 'PRIVACY_PENDING'

  // Aviso a los números internos configurados cuando la conversación pasa a atención humana/privacidad.
  if (handoffMode === 'HUMAN' || handoffMode === 'PRIVACY_HOLD') {
    const notifyPhones = settings.humanNotifyPhones ?? []
    if (notifyPhones.length > 0) {
      try {
        await notifyHumanHandoff({
          tenantId: batch.tenantId,
          instanceName: batch.instanceName,
          conversationKey: batch.conversationKey,
          customerName: customer?.name ?? null,
          customerPhone: phone,
          tenantName: tenant.name,
          mode: handoffMode,
          lastMessage: message || null,
          phones: notifyPhones,
          idempotencySeed: `chatbot-human-notify:${batch.id}`,
          send: options.send,
          env: process.env,
        })
      } catch (notifyError) {
        console.error('No se pudo enviar aviso de derivación a humano:', (notifyError as Error).message)
      }
    }
  }

  const nextHistory = resetApplied || privacyLocked
    ? []
    : [
        ...history,
        { role: 'user' as const, content: userHistoryContent },
        { role: 'assistant' as const, content: result.reply },
      ].slice(-12)

  // LLM2: resumen estructurado sin datos personales después de responder.
  let summaryUpdate: {
    summary?: ChatbotPrisma.NullableJsonNullValueInput | ChatbotPrisma.InputJsonValue
    summaryUpdatedAt?: Date | null
  } = {}
  if (privacyLocked) {
    summaryUpdate = { summary: ChatbotPrisma.JsonNull, summaryUpdatedAt: null }
  } else if (!resetApplied && !handoffMode && !manualResult) {
    const summarize = options.summarize ?? generateConversationSummary
    try {
      const updatedSummary: ConversationSummary | null = await summarize({
        previousSummary: storedSummary,
        history: cleanHistory,
        userMessage: userHistoryContent,
        assistantReply: result.reply,
      })
      if (updatedSummary) {
        summaryUpdate = {
          summary: updatedSummary as unknown as ChatbotPrisma.InputJsonValue,
          summaryUpdatedAt: now,
        }
      }
    } catch (error) {
      console.error('No se pudo generar el resumen estructurado (LLM2):', (error as Error).message)
    }
  }

  const conversationUpdate = privacyLocked
    ? {
        history: nextHistory,
        controlMode: handoffMode,
        sessionVersion: { increment: 1 },
        lastCommercialInboundAt: null,
        expiresAt: null,
        ...summaryUpdate,
      }
    : {
        history: nextHistory,
        ...(handoffMode || acceptedResetToBot ? { controlMode: handoffMode ?? 'BOT' } : {}),
        ...summaryUpdate,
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
