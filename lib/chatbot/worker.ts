import { createHash } from 'node:crypto'
import { Prisma as ChatbotPrisma } from '@/lib/generated/chatbot-client'
import { prisma } from '@/lib/prisma'
import { getChatbotDb } from './db'
import { CHATBOT_POLICY } from './config'
import { buildOfficialCatalog, detectBranchInText, formatBranchLabel } from './catalog'
import { DEFAULT_CHATBOT_SETTINGS, resolveNotifyRecipients, validateChatbotSettings } from './settings'
import { validateGeneralInfo } from './general-info'
import { generateBotReply, type AiTurn, type BotAiContext, type BotAiResult } from './ai'
import { isResetCommand } from './classifier'
import {
  buildGuardrailCorrection,
  normalizeWhatsAppFormatting,
  splitBotReplyIntoMessages,
  validateBotReplyDetailed,
  type GuardrailIssue,
} from './guardrails'
import { hasActiveClubStateReadOnly, lookupCustomerReadOnly } from './club-bridge'
import { buildActivePromotionsOffer, PRIVACY_REACTIVATION_HINT, type BotToolContext } from './tools'
import { notifyHumanHandoff } from './human-notify'
import { MAX_CORRECTIONS_PER_TENANT, adminPhoneSkipsPrivacyGate } from './admin-commands'
import {
  ENROLLMENT_HISTORY_LABEL,
  describeEnrollmentDraft,
  isAhoritaBankName,
  isEnrollmentCancel,
  isEnrollmentStartPhrase,
  processEnrollmentFlowResponse,
  processEnrollmentMessage,
} from './enrollment'
import {
  decodeEnrollmentFlowMarker,
  ENROLLMENT_FLOW_BODY,
  ENROLLMENT_FLOW_CTA,
  getEnrollmentFlowConfig,
  sendEnrollmentFlowMessage,
} from './enrollment-flow'
import { buildEnrollmentFormText, issueEnrollmentFormLink } from './enrollment-form'
import { isCedulaTakenByOther as isEnrollmentCedulaTakenByOther, syncEnrollmentCustomer } from './enrollment-sync'
import { logChatbotIncident, type ChatbotIncidentKind } from './incidents'
import {
  decodeAudioMarker,
  isAudioMarker,
  transcribeWhatsAppAudio,
  type GeminiTranscriptionResult,
} from './audio'
import { sendTextViaEvolution, type EvolutionSendResult } from './evolution-send'
import {
  extractPhoneFromRemoteJid,
  parseZernioRemoteJid,
  sendCarouselViaZernio,
  sendInteractiveViaZernio,
  type ZernioCarouselCard,
  type ZernioInteractivePayload,
} from './zernio'
import {
  buildBranchCarousel,
  buildBranchQuickChoice,
  buildEnrollmentFormCta,
  buildEnrollmentPaymentCta,
  buildEnrollmentStepInteractive,
  buildMainMenuInteractive,
  buildPrivacyNoticeCta,
  buildPrivacyReactivateCta,
  replyAsksForBranch,
  withInteractiveBody,
} from './interactive'
import {
  PRIVACY_DECLINED_REPLY,
  PRIVACY_DELETE_CANCELLED_REPLY,
  PRIVACY_DELETE_CONFIRM_PROMPT,
  PRIVACY_DELETE_REGISTERED_REPLY,
  classifyPrivacyConfirmation,
  isPrivacyClient,
  isPrivacyDeletionRequest,
  issuePrivacyEditLink,
  issuePrivacyNoticeLink,
  issuePrivacyReactivationInvite,
  recordPrivacyWithdrawalAudit,
  storePendingPrivacyMessage,
  withdrawPrivacyConsent,
} from './privacy-notice'
import { executePrivacyErasure, type PrivacyErasureResult } from './privacy-erasure'
import {
  buildHandoffSummaryFallback,
  generateConversationSummary,
  generateHandoffSummary,
  parseConversationSummary,
  type ConversationSummary,
  type HandoffSummaryInput,
} from './summary'

const RESET_REPLY = '🔄 Listo, tu historial de conversación fue reiniciado. ¿En qué puedo ayudarte?'
const TECHNICAL_AI_RETRY_REPLY =
  'Perdón, tuve un problema técnico para responderte. ¿Me escribes tu mensaje de nuevo, por favor?'
const TECHNICAL_AUDIO_RETRY_REPLY =
  'No pude escuchar tu audio. ¿Me lo reenvías o me escribes lo que necesitas?'

export type WorkerOptions = {
  now?: Date
  workerId?: string
  ai?: (context: BotAiContext) => Promise<BotAiResult>
  send?: (input: { tenantId: string; instanceName: string; phone: string; text: string; remoteJid?: string }) => Promise<EvolutionSendResult>
  transcribeAudio?: (input: {
    tenantId: string
    instanceName: string
    messageId: string
    mimeType: string | null
    mediaUrl?: string | null
    remoteJid?: string | null
  }) => Promise<GeminiTranscriptionResult>
  summarize?: typeof generateConversationSummary
  summarizeHandoff?: (input: HandoffSummaryInput) => Promise<string>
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
 * Agrega una oferta amable para conocer promociones al final de una respuesta.
 * Si la respuesta ya la incluye, no se duplica.
 */
export function appendPromotionOfferToReply(reply: string, offer: string | null): string {
  if (!offer) return reply
  const replyNorm = normalizePromotionText(reply)
  if (replyNorm.includes(normalizePromotionText(offer))) return reply
  const maxBase = Math.max(0, 4000 - offer.length - 2)
  const base = reply.length > maxBase ? reply.slice(0, maxBase).trimEnd() : reply
  return base ? `${base}\n\n${offer}` : offer
}

/**
 * Garantiza que la primera respuesta del bot se presente con el nombre del gimnasio.
 * Si la IA ya lo mencionó, deja la respuesta igual.
 */
export function ensureInitialIntroduction(reply: string, tenantName: string): string {
  const name = tenantName.trim()
  const text = reply.trim()
  if (!name || !text) return reply
  if (normalizePromotionText(text).includes(normalizePromotionText(name))) return reply
  const withoutGreeting = text.replace(/^¡?hola[!.,\s]*/i, '').trim()
  const introduction = `¡Hola! Soy el asistente de ${name}.`
  return withoutGreeting ? `${introduction} ${withoutGreeting}` : introduction
}

function messageMentionsPromotions(message: string): boolean {
  return /\b(promocion|promociones|promo|promos|oferta|ofertas|descuento|descuentos)\b/.test(
    normalizePromotionText(message)
  )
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
  const phone = extractPhoneFromRemoteJid(batch.remoteJid)
  if (!phone) return drop('cancelled_recipient')

  // Revalidar justo antes de responder: si Club tomó el turno, el bot no responde.
  if (await hasActiveClubStateReadOnly(batch.tenantId, phone, now)) {
    return drop('cancelled_club_state')
  }

  const [branches, plans, settingsRow, customer, correctionRows, adminPhoneRow, enrollmentDraftRow] =
    await Promise.all([
    prisma.branch.findMany({
      where: { tenantId: batch.tenantId, isActive: true },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        name: true,
        code: true,
        isMain: true,
        isActive: true,
        address: true,
        phone: true,
        latitude: true,
        longitude: true,
        mapUrl: true,
      },
    }),
    prisma.membershipPlan.findMany({
      where: { tenantId: batch.tenantId, isActive: true },
      orderBy: { price: 'asc' },
      select: { id: true, name: true, price: true, durationDays: true, isActive: true, branchId: true },
    }),
    db.chatbotSettings.findUnique({ where: { tenantId: batch.tenantId } }),
    lookupCustomerReadOnly(batch.tenantId, phone),
    db.chatbotCorrection
      .findMany({
        where: { tenantId: batch.tenantId },
        orderBy: { createdAt: 'asc' },
        select: { text: true },
        take: MAX_CORRECTIONS_PER_TENANT,
      })
      .catch(() => [] as Array<{ text: string }>),
    db.chatbotAdminPhone
      .findUnique({
        where: { tenantId_phone: { tenantId: batch.tenantId, phone } },
        select: { id: true },
      })
      .catch(() => null),
    db.chatbotEnrollmentDraft
      .findUnique({
        where: {
          tenantId_conversationKey: {
            tenantId: batch.tenantId,
            conversationKey: batch.conversationKey,
          },
        },
      })
      .catch(() => null),
  ])
  const corrections = correctionRows.map((row) => row.text)
  const isAdminPhone = Boolean(adminPhoneRow)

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
  let audioFailureDetail: string | null = null
  const resolvedParts: string[] = []
  for (const part of rawParts) {
    if (!isAudioMarker(part)) {
      resolvedParts.push(part)
      continue
    }
    const marker = decodeAudioMarker(part)
    if (!marker) {
      audioFailed = true
      audioFailureDetail = audioFailureDetail ?? 'marcador de audio inválido'
      continue
    }
    try {
      const transcription = await transcribe({
        tenantId: batch.tenantId,
        instanceName: batch.instanceName,
        messageId: marker.messageId,
        mimeType: marker.mimeType,
        mediaUrl: marker.mediaUrl ?? null,
        remoteJid: batch.remoteJid,
      })
      if (transcription.ok && transcription.text.trim()) {
        resolvedParts.push(transcription.text.trim())
      } else {
        audioFailed = true
        const reason = transcription.ok ? 'transcripción vacía' : transcription.error
        audioFailureDetail = audioFailureDetail ?? reason
        console.error('No se pudo transcribir audio del chatbot:', reason)
      }
    } catch (error) {
      audioFailed = true
      const message = (error as Error).message
      audioFailureDetail = audioFailureDetail ?? message
      console.error('No se pudo transcribir audio del chatbot:', message)
    }
  }
  const message = resolvedParts.join('\n').trim().slice(0, CHATBOT_POLICY.maxIncomingTextLength * 4)
  if (!message && !audioFailed) return drop('cancelled_empty_message')
  const enrollmentFlowData = decodeEnrollmentFlowMarker(message)
  // /reset puede llegar junto a mensajes posteriores en el mismo lote (ej. "/reset\nHola");
  // si cualquier parte del lote es /reset, se reinicia la conversación.
  const resetRequested =
    !enrollmentFlowData && (isResetCommand(message) || rawParts.some((part) => isResetCommand(part)))

  // Privacidad: solo los clientes existentes con cédula requieren aceptación previa.
  // Los leads (nombre + teléfono, sin cédula) se atienden normal. El número autorizado
  // solo omite la puerta si no es un cliente registrado con cédula.
  const clientWithCedula = isPrivacyClient(customer)
  const adminSkipsPrivacy = adminPhoneSkipsPrivacyGate(isAdminPhone, customer)
  let consentStatus: string | null = null
  let manualResult: BotAiResult | null = null
  let manualIncidentReason: string | null = null
  let acceptedResetToBot = false
  let interactiveOverride: ZernioInteractivePayload | null = null
  let branchCarouselOverride: { bodyText: string; cards: ZernioCarouselCard[] } | null = null
  let enrollmentFlowOverride: { body: string; cta: string } | null = null
  /** Fallo técnico (IA/audio): no se deriva a HUMAN ni se bloquea el chat; se revierte el turno. */
  let technicalFailureKind: 'AI_ERROR' | 'AUDIO_ERROR' | null = null

  if (!adminSkipsPrivacy && customer && clientWithCedula) {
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
        manualIncidentReason = 'baja_privacidad_confirmada'
        // Tras la baja se conserva el Customer: se ofrece un aviso nuevo para volver a autorizar y conversar.
        try {
          const invite = await issuePrivacyReactivationInvite({ tenantId: batch.tenantId, phone })
          if (invite) {
            manualResult = {
              ...manualResult,
              reply: `${PRIVACY_DELETE_REGISTERED_REPLY}\n\n${PRIVACY_REACTIVATION_HINT}`,
            }
            interactiveOverride = buildPrivacyReactivateCta(invite.url)
          }
        } catch (error) {
          console.error('No se pudo emitir el aviso para reactivar el chat tras la baja:', (error as Error).message)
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
      manualIncidentReason = 'privacidad_rechazada'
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
          manualIncidentReason = 'privacidad_rechazada'
        } else {
          manualResult = {
            reply: 'No puedo enviarte el enlace de privacidad en este momento. Te derivamos con recepción para ayudarte.',
            handoff: true,
            controlMode: 'HUMAN',
            serverAuthored: true,
          }
          manualIncidentReason = 'enlace_privacidad_fallido'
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
          reply: resetRequested
            ? `Para reiniciar la conversación primero abre el enlace del aviso de privacidad y elige "Acepto el aviso" o "No acepto". ${link.message}`
            : link.message,
          handoff: true,
          controlMode: 'PRIVACY_PENDING',
          serverAuthored: true,
        }
        interactiveOverride = buildPrivacyNoticeCta(link.url)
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
  } else if (!adminSkipsPrivacy && conversation.controlMode === 'PRIVACY_CONFIRM') {
    acceptedResetToBot = true
  }

  // Pre-inscripción guiada (híbrida): los datos válidos los captura el servidor sin IA
  // y la cédula nunca se envía al modelo; si el mensaje es una duda o comentario que no
  // corresponde al paso, la IA responde y recuerda el paso pendiente sin perder el borrador.
  let enrollmentHistoryLabel: string | null = null
  let enrollmentHelp: { step: string; prompt: string; collected?: string } | null = null
  let enrollmentHelpInteractive: ZernioInteractivePayload | null = null
  let staffNoticeSummary: string | null = null
  const isCedulaTakenByOther = (cedula: string): Promise<boolean> =>
    isEnrollmentCedulaTakenByOther(batch.tenantId, phone, cedula)

  if (enrollmentFlowData && !resetRequested && !manualResult) {
    // Respuesta del formulario nativo (WhatsApp Flow): se valida y procesa todo en servidor.
    enrollmentHistoryLabel = ENROLLMENT_HISTORY_LABEL
    try {
      const processed = await processEnrollmentFlowResponse({
        db,
        tenantId: batch.tenantId,
        instanceName: batch.instanceName,
        conversationKey: batch.conversationKey,
        phone,
        data: enrollmentFlowData,
        catalog,
        isCedulaTakenByOther,
        syncCustomer: syncEnrollmentCustomer,
      })
      enrollmentHistoryLabel = processed.historyLabel
      if (processed.kind === 'continue') {
        manualResult = { reply: processed.reply, handoff: false, serverAuthored: true }
        // Transferencia desde el formulario: botón nativo de pago Ahorita solo si el banco es Banco de Loja.
        if (isAhoritaBankName(processed.bankName)) {
          interactiveOverride = buildEnrollmentPaymentCta(processed.reply)
        }
      } else if (processed.kind === 'invalid') {
        manualResult = { reply: processed.reply, handoff: false, serverAuthored: true }
      } else if (processed.kind === 'registered') {
        manualResult = { reply: processed.reply, handoff: false, serverAuthored: true }
        staffNoticeSummary = processed.handoffSummary
      } else if (processed.kind === 'handoff') {
        manualResult = {
          reply: processed.reply,
          handoff: true,
          controlMode: 'HUMAN',
          serverAuthored: true,
          handoffReason: processed.handoffReason,
          handoffSummary: processed.handoffSummary,
        }
        manualIncidentReason = processed.incidentReason
      }
    } catch (error) {
      console.error('No se pudo procesar el formulario de pre-inscripción:', (error as Error).message)
      manualResult = {
        reply:
          'No pude procesar tu formulario de pre-inscripción en este momento. Escríbenos en unos minutos o consulta en recepción.',
        handoff: false,
        serverAuthored: true,
      }
    }
  } else if (enrollmentDraftRow && message && !resetRequested && !manualResult) {
    const reopenedFormLink = isEnrollmentStartPhrase(message)
      ? await issueEnrollmentFormLink({
          tenantId: batch.tenantId,
          instanceName: batch.instanceName,
          conversationKey: batch.conversationKey,
          remoteJid: batch.remoteJid,
          phone,
        }).catch(() => null)
      : null
    if (reopenedFormLink) {
      const zernioTarget = parseZernioRemoteJid(batch.remoteJid)
      enrollmentHistoryLabel = ENROLLMENT_HISTORY_LABEL
      manualResult = {
        reply: buildEnrollmentFormText(reopenedFormLink.url),
        handoff: false,
        serverAuthored: true,
      }
      if (zernioTarget) interactiveOverride = buildEnrollmentFormCta(reopenedFormLink.url)
    } else if (isEnrollmentCancel(message)) {
      await db.chatbotEnrollmentDraft
        .deleteMany({ where: { tenantId: batch.tenantId, conversationKey: batch.conversationKey } })
        .catch(() => null)
      manualResult = {
        reply: 'Cancelamos la pre-inscripción. ¿En qué más puedo ayudarte?',
        handoff: false,
        serverAuthored: true,
      }
      enrollmentHistoryLabel = ENROLLMENT_HISTORY_LABEL
    } else {
      try {
        const processed = await processEnrollmentMessage({
          db,
          tenantId: batch.tenantId,
          instanceName: batch.instanceName,
          conversationKey: batch.conversationKey,
          phone,
          draft: enrollmentDraftRow,
          message,
          catalog,
          isCedulaTakenByOther,
          syncCustomer: syncEnrollmentCustomer,
        })
        enrollmentHistoryLabel = processed.historyLabel
        if (processed.kind === 'continue') {
          manualResult = { reply: processed.reply, handoff: false, serverAuthored: true }
          const nextDraft = await db.chatbotEnrollmentDraft
            .findUnique({
              where: {
                tenantId_conversationKey: {
                  tenantId: batch.tenantId,
                  conversationKey: batch.conversationKey,
                },
              },
              select: { step: true, branchId: true, bankName: true },
            })
            .catch(() => null)
          if (nextDraft) {
            interactiveOverride =
              nextDraft.step === 'CAPTURA'
                ? isAhoritaBankName(nextDraft.bankName)
                  ? buildEnrollmentPaymentCta(processed.reply)
                  : null
                : buildEnrollmentStepInteractive({
                    step: nextDraft.step,
                    catalog,
                    branchId: nextDraft.branchId,
                  })
          }
        } else if (processed.kind === 'help') {
          enrollmentHelp = {
            step: processed.step,
            prompt: processed.prompt,
            collected: describeEnrollmentDraft(enrollmentDraftRow),
          }
          enrollmentHelpInteractive = buildEnrollmentStepInteractive({
            step: processed.step,
            catalog,
            branchId: enrollmentDraftRow.branchId,
          })
        } else if (processed.kind === 'registered') {
          // Se avisa a recepción, pero el bot sigue atendiendo dudas (horarios, etc.).
          manualResult = { reply: processed.reply, handoff: false, serverAuthored: true }
          staffNoticeSummary = processed.handoffSummary
        } else if (processed.kind === 'invalid') {
          manualResult = { reply: processed.reply, handoff: false, serverAuthored: true }
        } else {
          manualResult = {
            reply: processed.reply,
            handoff: true,
            controlMode: 'HUMAN',
            serverAuthored: true,
            handoffReason: processed.handoffReason,
            handoffSummary: processed.handoffSummary,
          }
          manualIncidentReason = processed.incidentReason
        }
      } catch (error) {
        console.error('No se pudo procesar la pre-inscripción:', (error as Error).message)
        manualResult = {
          reply:
            'No pude continuar con tu pre-inscripción en este momento. Escríbenos en unos minutos o consulta en recepción.',
          handoff: false,
          serverAuthored: true,
        }
        enrollmentHistoryLabel = ENROLLMENT_HISTORY_LABEL
      }
    }
  }

  const history = Array.isArray(conversation.history) ? (conversation.history as unknown as AiTurn[]) : []
  const cleanHistory = resetRequested
    ? []
    : history.filter(
        (turn) => turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string'
      )
  const userHistoryContent = enrollmentHistoryLabel ?? (message || '[audio]')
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
    isAdminPhone,
    customer: customer
      ? {
          membershipActive: customer.membershipActive,
          membershipExpiry: customer.membershipExpiry,
          wallet: customer.wallet,
        }
      : null,
    ...(customer && clientWithCedula
      ? {
          requestPrivacyEditLink: async () => {
            const link = await issuePrivacyEditLink({ tenantId: batch.tenantId, customerId: customer.id })
            return link.ok
              ? { ok: true as const, message: link.message }
              : { ok: false as const, reason: link.reason }
          },
        }
      : {}),
  }
  const context: BotAiContext = {
    tenantName: tenant.name,
    catalog,
    settings,
    toolContext,
    history: cleanHistory,
    summary: resetRequested ? null : storedSummary,
    corrections,
    ...(enrollmentHelp ? { enrollmentHelp } : {}),
    message,
  }

  let result: BotAiResult
  let rawAiResult: BotAiResult | null = null
  let guardrailIssue: GuardrailIssue | null = null
  let guardrailCorrected = false
  if (manualResult) {
    result = manualResult
  } else if (!message && audioFailed) {
    technicalFailureKind = 'AUDIO_ERROR'
    result = {
      reply: TECHNICAL_AUDIO_RETRY_REPLY,
      handoff: false,
      serverAuthored: true,
    }
  } else if (resetRequested) {
    result = { reply: RESET_REPLY, handoff: false, reset: true, serverAuthored: true }
  } else {
    try {
      const raw = await ai(context)
      rawAiResult = raw
      const validation = validateBotReplyDetailed(raw, context)
      result = validation.result
      guardrailIssue = validation.issue ?? null
      // Si el guardrail bloqueó un precio/enlace inventado, se pide a la IA corregir y se reintenta una vez.
      if (
        validation.issue &&
        (validation.issue.code === 'invented_price' || validation.issue.code === 'disallowed_url')
      ) {
        try {
          const retryRaw = await ai({
            ...context,
            correctionNote: buildGuardrailCorrection(validation.issue),
          })
          const retryValidation = validateBotReplyDetailed(retryRaw, context)
          if (retryRaw.diagnostic) {
            rawAiResult = retryRaw
            result = retryValidation.result
            guardrailIssue = null
          } else if (!retryValidation.issue) {
            result = retryValidation.result
            guardrailCorrected = true
            guardrailIssue = {
              ...validation.issue,
              details: { ...(validation.issue.details ?? {}), correctedByRetry: true },
            }
          } else {
            rawAiResult = retryRaw
            result = retryValidation.result
            guardrailIssue = {
              ...retryValidation.issue,
              details: {
                ...(retryValidation.issue.details ?? {}),
                firstIssue: validation.issue.code,
                retried: true,
              },
            }
          }
        } catch (retryError) {
          console.error(
            'No se pudo reintentar la respuesta bloqueada por guardrail:',
            (retryError as Error).message
          )
        }
      }
    } catch (error) {
      const message = (error as Error).message
      console.error('Error generando respuesta del chatbot:', message)
      // Ante un fallo inesperado de la IA no se deja al cliente sin respuesta: se deriva y se registra.
      rawAiResult = {
        reply: 'No puedo responderte automáticamente en este momento. Te derivamos con recepción para ayudarte.',
        handoff: true,
        controlMode: 'HUMAN',
        serverAuthored: true,
        handoffReason: `Error generando respuesta: ${message}`,
        handoffSource: 'provider_error',
        diagnostic: {
          kind: 'AI_ERROR',
          reason: 'ai_exception',
          summary: `Error generando respuesta del chatbot: ${message}`,
        },
      }
      result = rawAiResult
    }
  }

  // Fallo técnico del proveedor de IA: se reintenta una vez antes de rendirse.
  if (!manualResult && rawAiResult?.diagnostic) {
    try {
      const retry = await ai(context)
      if (!retry.diagnostic) {
        const retryValidation = validateBotReplyDetailed(retry, context)
        rawAiResult = retry
        result = retryValidation.result
        guardrailIssue = retryValidation.issue ?? null
      }
    } catch (retryError) {
      console.error('No se pudo reintentar la respuesta del chatbot:', (retryError as Error).message)
    }
  }
  // Si aun así falla la IA, el chat NO pasa a HUMAN: se pide al cliente reintentar y se conserva el historial anterior.
  if (!manualResult && rawAiResult?.diagnostic) {
    technicalFailureKind = 'AI_ERROR'
    result = {
      reply: TECHNICAL_AI_RETRY_REPLY,
      handoff: false,
      serverAuthored: true,
    }
    interactiveOverride = null
  }

  // Si la IA inició la pre-inscripción, crear el borrador guiado para los siguientes mensajes.
  if (
    !technicalFailureKind &&
    !manualResult &&
    !result.handoff &&
    result.enrollmentStart &&
    !resetRequested &&
    !enrollmentDraftRow
  ) {
    const start = result.enrollmentStart
    const draftData = {
      step: start.step,
      branchId: start.branchId,
      branchName: start.branchName,
      planId: start.planId,
      planName: start.planName,
      planPrice: start.planPrice,
      planDurationDays: start.planDurationDays,
      nombres: start.nombres,
      apellidos: start.apellidos,
      cedula: null,
      paymentMethod: null,
    }
    try {
      await db.chatbotEnrollmentDraft.upsert({
        where: {
          tenantId_conversationKey: {
            tenantId: batch.tenantId,
            conversationKey: batch.conversationKey,
          },
        },
        create: {
          tenantId: batch.tenantId,
          instanceName: batch.instanceName,
          conversationKey: batch.conversationKey,
          ...draftData,
        },
        update: draftData,
      })
    } catch (error) {
      console.error('No se pudo iniciar el borrador de pre-inscripción:', (error as Error).message)
    }
    const flowConfig = getEnrollmentFlowConfig()
    const zernioTargetForFlow = parseZernioRemoteJid(batch.remoteJid)
    const formLink =
      !interactiveOverride && !result.handoff
        ? await issueEnrollmentFormLink({
            tenantId: batch.tenantId,
            instanceName: batch.instanceName,
            conversationKey: batch.conversationKey,
            remoteJid: batch.remoteJid,
            phone,
          }).catch((error) => {
            console.error('No se pudo emitir el formulario web de pre-inscripción:', (error as Error).message)
            return null
          })
        : null
    if (formLink) {
      // Formulario web en la landing, abierto con botón CTA dentro de WhatsApp.
      // El texto conserva el enlace como respaldo si el canal no admite CTA.
      result = { ...result, reply: buildEnrollmentFormText(formLink.url) }
      if (zernioTargetForFlow) interactiveOverride = buildEnrollmentFormCta(formLink.url)
    } else if (!interactiveOverride && !result.handoff && flowConfig && zernioTargetForFlow) {
      // Formulario nativo (WhatsApp Flow). Si falla el envío, el outbox manda el prompt de texto como respaldo.
      enrollmentFlowOverride = { body: ENROLLMENT_FLOW_BODY, cta: ENROLLMENT_FLOW_CTA }
    } else if (!interactiveOverride && !result.handoff) {
      interactiveOverride = buildEnrollmentStepInteractive({
        step: start.step,
        catalog,
        branchId: start.branchId,
      })
    }
  }

  // En la primera respuesta de la conversación, garantizar que el bot se presente con el nombre del gimnasio.
  const hasPreviousAssistantReply =
    cleanHistory.some((turn) => turn.role === 'assistant') || Boolean(storedSummary)
  if (
    !technicalFailureKind &&
    !hasPreviousAssistantReply &&
    !manualResult &&
    !result.handoff &&
    !result.controlMode &&
    !result.reset &&
    !resetRequested
  ) {
    result = { ...result, reply: ensureInitialIntroduction(result.reply, tenant.name) }
    if (!interactiveOverride && !result.enrollmentStart) {
      interactiveOverride = buildMainMenuInteractive()
    }
  }

  // Después de /reset se muestra el menú principal con botones nativos, confirmando el reinicio en el texto visible.
  if (resetRequested && !manualResult && !interactiveOverride && !result.handoff) {
    interactiveOverride = withInteractiveBody(buildMainMenuInteractive(), result.reply)
  }

  // Promociones: en vez de enviarlas de golpe, se ofrece conocerlas una sola vez por conversación.
  const promotionsShown = result.promotionsShown === true
  let promotionOfferSent = false
  const promotionOffer = buildActivePromotionsOffer(toolContext)
  if (
    promotionOffer &&
    !technicalFailureKind &&
    !conversation.promotionOfferSentAt &&
    !conversation.promotionsShownAt &&
    !promotionsShown &&
    !result.handoff &&
    !result.controlMode &&
    !result.reset &&
    !resetRequested &&
    !manualResult &&
    !messageMentionsPromotions(message)
  ) {
    const withOffer = appendPromotionOfferToReply(result.reply, promotionOffer)
    if (withOffer !== result.reply) {
      result = { ...result, reply: withOffer }
      promotionOfferSent = true
    }
  }

  // Último filtro antes de guardar/enviar: texto plano sin asteriscos ni Markdown.
  result = { ...result, reply: normalizeWhatsAppFormatting(result.reply) }

  // Si la IA respondió una duda dentro de la pre-inscripción, se reenvían los botones del paso
  // conservando la respuesta de la IA como texto visible del mensaje.
  if (
    !technicalFailureKind &&
    enrollmentHelpInteractive &&
    !manualResult &&
    !result.handoff &&
    !result.controlMode &&
    !result.reset &&
    !interactiveOverride
  ) {
    interactiveOverride = withInteractiveBody(enrollmentHelpInteractive, result.reply)
  }

  // Si el bot pregunta por la sede (planes, horarios, sedes), ofrecer botones de sede.
  if (
    !manualResult &&
    !result.handoff &&
    !result.controlMode &&
    !result.reset &&
    !resetRequested &&
    !interactiveOverride &&
    !result.enrollmentStart &&
    replyAsksForBranch(result.reply)
  ) {
    const quick = buildBranchQuickChoice(catalog.branches)
    if (quick) {
      interactiveOverride = withInteractiveBody(quick, result.reply)
      branchCarouselOverride = buildBranchCarousel(catalog.branches, result.reply)
    }
  }

  const messageParts = interactiveOverride || enrollmentFlowOverride
    ? [result.reply]
    : splitBotReplyIntoMessages(result.reply)
  const outboxRows: Array<{ id: string; text: string; status: string }> = []
  const interactiveByOutboxId = new Map<string, ZernioInteractivePayload>()
  const carouselByOutboxId = new Map<string, { bodyText: string; cards: ZernioCarouselCard[] }>()
  const flowByOutboxId = new Map<string, { body: string; cta: string }>()
  for (let index = 0; index < messageParts.length; index += 1) {
    const idempotencyKey = createHash('sha256')
      .update(index === 0 ? `chatbot-outbox:${batch.id}` : `chatbot-outbox:${batch.id}:${index}`)
      .digest('hex')
    let outboxRow = await db.chatbotOutbox.findUnique({ where: { idempotencyKey } })
    if (!outboxRow) {
      try {
        outboxRow = await db.chatbotOutbox.create({
          data: {
            tenantId: batch.tenantId,
            instanceName: batch.instanceName,
            conversationKey: batch.conversationKey,
            remoteJid: batch.remoteJid,
            text: messageParts[index],
            status: 'PENDING',
            idempotencyKey,
          },
        })
      } catch (error) {
        if ((error as { code?: string })?.code === 'P2002') {
          outboxRow = await db.chatbotOutbox.findUnique({ where: { idempotencyKey } })
        } else {
          throw error
        }
      }
    }
    if (outboxRow) {
      outboxRows.push(outboxRow)
      if (index === 0 && interactiveOverride) {
        interactiveByOutboxId.set(outboxRow.id, interactiveOverride)
      }
      if (index === 0 && branchCarouselOverride) {
        carouselByOutboxId.set(outboxRow.id, branchCarouselOverride)
      }
      if (index === 0 && enrollmentFlowOverride) {
        flowByOutboxId.set(outboxRow.id, enrollmentFlowOverride)
      }
    }
  }
  const outboxIds = outboxRows.map((row) => row.id)

  let status = 'queued_outbox'
  // Envío real solo con interruptor explícito; por defecto queda en outbox para conciliación.
  if (process.env.CHATBOT_SEND_ENABLED === 'true') {
    const send = options.send ?? sendTextViaEvolution
    const zernioTarget = parseZernioRemoteJid(batch.remoteJid)
    let sentAny = false
    for (const row of outboxRows) {
      if (row.status !== 'PENDING') continue
      const interactivePayload = interactiveByOutboxId.get(row.id)
      const carouselPayload = carouselByOutboxId.get(row.id)
      const flowPayload = flowByOutboxId.get(row.id)
      let sent: EvolutionSendResult
      if (flowPayload && zernioTarget && !options.send) {
        const flowSent = await sendEnrollmentFlowMessage({
          conversationId: zernioTarget.conversationId,
          body: flowPayload.body,
          cta: flowPayload.cta,
        })
        if (flowSent.ok || flowSent.uncertain) {
          sent = flowSent
        } else {
          console.error('No se pudo enviar el formulario nativo; se envía texto de respaldo:', flowSent.error)
          sent = await send({
            tenantId: batch.tenantId,
            instanceName: batch.instanceName,
            phone,
            text: row.text,
            remoteJid: batch.remoteJid,
          })
        }
      } else if (carouselPayload && interactivePayload && zernioTarget && !options.send) {
        sent = await sendCarouselViaZernio({
          conversationId: zernioTarget.conversationId,
          bodyText: carouselPayload.bodyText,
          cards: carouselPayload.cards,
          fallbackInteractive: interactivePayload,
          fallbackText: row.text,
        })
      } else if (interactivePayload && zernioTarget && !options.send) {
        sent = await sendInteractiveViaZernio({
          conversationId: zernioTarget.conversationId,
          interactive: interactivePayload,
          fallbackText: row.text,
        })
      } else {
        sent = await send({
          tenantId: batch.tenantId,
          instanceName: batch.instanceName,
          phone,
          text: row.text,
          remoteJid: batch.remoteJid,
        })
      }
      if (sent.ok) {
        await db.chatbotOutbox.update({
          where: { id: row.id },
          data: {
            status: 'SENT',
            evolutionMessageId: sent.messageId ?? null,
            attempts: { increment: 1 },
            lastError: null,
          },
        })
        row.status = 'SENT'
        sentAny = true
      } else {
        const outboxStatus = sent.uncertain ? 'UNCERTAIN' : 'FAILED'
        await db.chatbotOutbox.update({
          where: { id: row.id },
          data: {
            status: outboxStatus,
            attempts: { increment: 1 },
            lastError: sent.error ?? null,
          },
        })
        row.status = outboxStatus
        status = outboxStatus.toLowerCase()
        break
      }
    }
    if (sentAny && status === 'queued_outbox') status = 'sent'
  }

  const resetApplied = !manualResult && (resetRequested || result.reset === true)
  const handoffMode =
    !resetApplied && result.handoff ? result.controlMode ?? 'HUMAN' : null
  const privacyLocked = handoffMode === 'PRIVACY_HOLD' || handoffMode === 'PRIVACY_PENDING'

  // Registro de incidencias para diagnostico (no bloquea la respuesta si falla).
  let incidentKind: ChatbotIncidentKind | null = null
  let incidentReason = ''
  let incidentSummary: string | null = null
  let incidentRawReply: string | null = null
  let incidentDetails: Record<string, unknown> | null = null
  if (guardrailIssue) {
    incidentKind = 'GUARDRAIL'
    incidentReason = guardrailIssue.code
    incidentSummary = guardrailCorrected
      ? `${guardrailIssue.summary} La IA corrigió la respuesta automáticamente.`
      : `${guardrailIssue.summary} Se reemplazó por derivación a recepción.`
    incidentRawReply = rawAiResult?.reply ?? null
    incidentDetails = {
      ...(guardrailIssue.details ?? {}),
      handoffMode,
      finalReply: result.reply,
      correctedByRetry: guardrailCorrected,
      provider: process.env.CHATBOT_AI_PROVIDER || null,
    }
  } else if (rawAiResult?.diagnostic) {
    incidentKind = 'AI_ERROR'
    incidentReason = rawAiResult.diagnostic.reason
    incidentSummary = `${rawAiResult.diagnostic.summary} Se pidió al cliente reintentar; la conversación sigue activa con el bot.`
    incidentDetails = {
      ...(rawAiResult.diagnostic.details ?? {}),
      handoffMode,
      retried: true,
    }
  } else if (!manualResult && !message && audioFailed) {
    incidentKind = 'AUDIO_ERROR'
    incidentReason = 'transcription_failed'
    incidentSummary = `${
      audioFailureDetail
        ? `No se pudo transcribir el audio: ${audioFailureDetail}`
        : 'No se pudo transcribir el audio.'
    } Se pidió al cliente reenviar o escribir; la conversación sigue activa con el bot.`
    incidentDetails = { handoffMode }
  } else if (handoffMode === 'HUMAN' || handoffMode === 'PRIVACY_HOLD') {
    incidentKind = handoffMode === 'PRIVACY_HOLD' ? 'HANDOFF_PRIVACY' : 'HANDOFF_HUMAN'
    if (manualResult) {
      incidentReason = manualIncidentReason ?? (handoffMode === 'PRIVACY_HOLD' ? 'flujo_privacidad' : 'flujo_manual')
      incidentSummary = incidentReason === 'privacidad_rechazada'
        ? 'El cliente rechazó el aviso de privacidad; se deriva a recepción.'
        : incidentReason === 'enlace_privacidad_fallido'
          ? 'No se pudo enviar el enlace de privacidad; se deriva a recepción.'
          : incidentReason === 'baja_privacidad_confirmada'
            ? 'El cliente confirmó la baja de privacidad.'
            : incidentReason === 'preinscripcion_registrada'
              ? 'Solicitud de pre-inscripción registrada; derivada a recepción para confirmar pago y activación.'
              : incidentReason === 'preinscripcion_plan_caja'
                ? 'El cliente intentó pre-inscribirse en un plan UNL/UTPL; solo se inscribe en caja con verificación de estudiante.'
                : incidentReason === 'preinscripcion_cedula_duplicada'
                  ? 'El cliente intentó pre-inscribirse con una cédula ya registrada con otro número; derivado a recepción.'
                  : incidentReason === 'preinscripcion_sync_cliente_fallida'
                    ? 'No se pudo sincronizar el cliente con recepción desde la pre-inscripción; derivado a recepción.'
                    : 'Derivación por flujo de privacidad.'
    } else if (result.handoffSource === 'ai_tool') {
      incidentReason = handoffMode === 'PRIVACY_HOLD' ? 'ia_solicito_privacidad' : 'ia_solicito_humano'
      incidentSummary = result.handoffReason ?? 'La IA solicitó derivar la conversación.'
    } else {
      incidentReason = handoffMode === 'PRIVACY_HOLD' ? 'derivacion_privacidad' : 'derivacion_humana'
      incidentSummary = result.handoffReason ?? 'La conversación se derivó a recepción.'
    }
    incidentDetails = {
      handoffMode,
      handoffSource: result.handoffSource ?? (manualResult ? 'manual' : 'desconocido'),
      handoffReason: result.handoffReason ?? null,
      finalReply: result.reply,
    }
  }
  if (incidentKind) {
    await logChatbotIncident(
      {
        tenantId: batch.tenantId,
        instanceName: batch.instanceName,
        conversationKey: batch.conversationKey,
        remoteJid: batch.remoteJid,
        kind: incidentKind,
        reason: incidentReason,
        summary: incidentSummary,
        userMessage: message || (!manualResult && audioFailed ? '[audio]' : null),
        aiRawReply: incidentRawReply,
        details: incidentDetails,
      },
      db,
      now
    )
  }

  // Aviso a los números internos configurados cuando la conversación pasa a atención humana/privacidad
  // o cuando se registra una pre-inscripción (en ese caso el bot sigue activo).
  if (staffNoticeSummary || handoffMode === 'HUMAN' || handoffMode === 'PRIVACY_HOLD') {
    const recentUserMessages = [
      ...cleanHistory
        .filter((turn) => turn.role === 'user')
        .map((turn) => turn.content),
      ...(message ? [message] : []),
    ]
    const lastAssistantReply =
      [...cleanHistory].reverse().find((turn) => turn.role === 'assistant')?.content ?? null
    const noticeMode = staffNoticeSummary
      ? ('ENROLLMENT' as const)
      : handoffMode === 'PRIVACY_HOLD' && manualIncidentReason === 'baja_privacidad_confirmada'
        ? ('PRIVACY_DELETION' as const)
        : (handoffMode as 'HUMAN' | 'PRIVACY_HOLD')
    let handoffSummary: string | null = staffNoticeSummary ?? result.handoffSummary ?? null
    if (!staffNoticeSummary && noticeMode === 'HUMAN' && !handoffSummary) {
      const summaryInput: HandoffSummaryInput = {
        tenantName: tenant.name,
        messages: recentUserMessages,
        lastMessage: message || null,
        lastAssistantReply,
        previousSummary: storedSummary,
      }
      const summarizeHandoff = options.summarizeHandoff ?? generateHandoffSummary
      handoffSummary = await summarizeHandoff(summaryInput).catch(() =>
        buildHandoffSummaryFallback(summaryInput)
      )
    }
    // Sede de la conversación para dirigir el aviso a la recepción correcta; si no eligió sede, usa la matriz.
    const recentUserTexts = [...cleanHistory]
      .reverse()
      .filter((turn) => turn.role === 'user')
      .map((turn) => turn.content)
    const branchCandidates = [message, ...recentUserTexts, storedSummary?.sede ?? '', handoffSummary ?? '']
    const detectedBranch =
      branchCandidates
        .map((text) => detectBranchInText(catalog.branches, text || ''))
        .find((branch): branch is NonNullable<typeof branch> => Boolean(branch)) ?? null
    const defaultBranch = catalog.branches.find((branch) => branch.isMain) ?? catalog.branches[0] ?? null
    const branchForNotice = detectedBranch ?? defaultBranch
    const notifyBranchName = formatBranchLabel(branchForNotice)
    const resolvedRecipients = resolveNotifyRecipients(settings, branchForNotice?.id ?? null, now)
    const notifyPhones = resolvedRecipients.map((recipient) => recipient.phone)
    const recipientNames: Record<string, string | null> = {}
    for (const recipient of resolvedRecipients) recipientNames[recipient.phone] = recipient.name
    if (notifyPhones.length > 0) {
      try {
        await notifyHumanHandoff({
          tenantId: batch.tenantId,
          instanceName: batch.instanceName,
          conversationKey: batch.conversationKey,
          customerName: customer?.name ?? null,
          customerPhone: phone,
          tenantName: tenant.name,
          mode: noticeMode,
          branchId: branchForNotice?.id ?? null,
          branchName: notifyBranchName,
          lastMessage: message || null,
          summary: handoffSummary,
          phones: notifyPhones,
          recipientNames,
          idempotencySeed: `chatbot-human-notify:${batch.id}`,
          send: options.send,
          env: process.env,
        })
      } catch (notifyError) {
        console.error('No se pudo enviar aviso de derivación a humano:', (notifyError as Error).message)
      }
    }
  }

  const technicalRollback = technicalFailureKind !== null
  const nextHistory = privacyLocked
    ? []
    : resetApplied
      ? [{ role: 'assistant' as const, content: result.reply }]
      : technicalRollback
        ? cleanHistory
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
  } else if (!resetApplied && !handoffMode && !manualResult && !enrollmentHelp && !technicalRollback) {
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
        ...(handoffMode === 'HUMAN'
          ? { expiresAt: new Date(now.getTime() + CHATBOT_POLICY.humanControlMs) }
          : {}),
        ...(promotionOfferSent ? { promotionOfferSentAt: now } : {}),
        ...(promotionsShown ? { promotionsShownAt: now } : {}),
        ...summaryUpdate,
      }

  const conversationScope = {
    tenantId: batch.tenantId,
    instanceName: batch.instanceName,
    conversationKey: batch.conversationKey,
  }

  if (resetApplied) {
    // /reset limpia el historial previo de ese número (conversación, lotes, salidas y borrador),
    // pero deja la conversación en BOT con el saludo de reinicio como contexto para que el
    // siguiente mensaje no se trate otra vez como "primer mensaje" (evita re-saludo y menú repetido).
    await db.$transaction(async (tx) => {
      await tx.chatbotConversation.deleteMany({ where: conversationScope })
      await tx.chatbotInboundEvent.updateMany({
        // Se conservan intactas las entradas de privacidad/humano como evidencia de recepción.
        where: { ...conversationScope, route: 'bot' },
        data: { text: null, status: 'PROCESSED', processedAt: now },
      })
      await tx.chatbotOutbox.deleteMany({
        where: {
          ...conversationScope,
          ...(outboxIds.length > 0 ? { id: { notIn: outboxIds } } : {}),
        },
      })
      await tx.chatbotBatch.deleteMany({ where: conversationScope })
      await tx.chatbotEnrollmentDraft.deleteMany({ where: conversationScope })
      await tx.chatbotConversation.create({
        data: {
          ...conversationScope,
          remoteJid: batch.remoteJid,
          controlMode: 'BOT',
          history: [{ role: 'assistant', content: result.reply }],
          lastCommercialInboundAt: now,
          expiresAt: new Date(now.getTime() + CHATBOT_POLICY.memoryMs),
        },
      })
    })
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
