import { createHash } from 'node:crypto'
import { Prisma as ChatbotPrisma } from '@/lib/generated/chatbot-client'
import { prisma } from '@/lib/prisma'
import { getChatbotDb } from './db'
import { CHATBOT_POLICY } from './config'
import {
  classifyIncomingMessage,
  isResetCommand,
  type ClubStateSnapshot,
  type IngressRoute,
} from './classifier'
import {
  createLeadCustomerIfMissing,
  getActiveClubStateTypesReadOnly,
  lookupCustomerReadOnly,
} from './club-bridge'
import { HUMAN_REPLY, PRIVACY_REACTIVATION_HINT, PRIVACY_REPLY } from './tools'
import { ENROLLMENT_CAPTURE_MARKER } from './enrollment'
import { isEnrollmentFlowMarker } from './enrollment-flow'
import { sendTextViaEvolution } from './evolution-send'
import { buildPrivacyReactivateCta } from './interactive'
import { issuePrivacyReactivationInvite } from './privacy-notice'
import {
  extractPhoneFromRemoteJid,
  parseZernioRemoteJid,
  sendInteractiveViaZernio,
  type ZernioInteractivePayload,
} from './zernio'
import { buildConversationKey } from './conversation-key'

export { buildConversationKey } from './conversation-key'
import { encodeAudioMarker } from './audio'
import { logChatbotIncident } from './incidents'
import { recordAudit } from '@/lib/audit'
import {
  executeAdminCommand,
  adminPhoneSkipsPrivacyGate,
  isAuthorizedAdminPhone,
  parseAdminCommand,
  type AdminCommand,
} from './admin-commands'

export type ChatbotIngressInput = {
  tenantId: string
  tenantSlug: string
  instanceName: string | null
  phone: string
  remoteJid: string
  messageId: string | null
  text: string
  hasMedia: boolean
  isAudio?: boolean
  audioMimeType?: string | null
  audioMediaUrl?: string | null
  senderName?: string | null
}

export type ChatbotIngressResult = {
  stop: boolean
  status?: string
}

export const MEDIA_NOTICE_REPLY =
  'Por ahora no puedo ver imágenes, videos ni archivos. Escríbeme tu consulta en texto y con gusto te ayudo.'
export const AUDIO_DISABLED_REPLY =
  'Por ahora no puedo escuchar notas de voz. Escríbeme tu consulta en texto y con gusto te ayudo.'
export const AUDIO_PENDING_CLUB_REPLY =
  'Por ahora no puedo procesar notas de voz mientras completas el proceso en curso. Escríbeme en texto, por favor.'

export function humanControlUntil(now: Date): Date {
  return new Date(now.getTime() + CHATBOT_POLICY.humanControlMs)
}

/**
 * Una conversación en atención humana vuelve automáticamente al bot después de
 * 1 hora desde el último handoff o mensaje humano. Se usa el menor entre el
 * vencimiento explícito y updatedAt + 1 h para cubrir conversaciones antiguas.
 */
export function isHumanConversationExpired(
  conversation: { controlMode: string; expiresAt?: Date | string | null; updatedAt?: Date | string | null },
  now: Date
): boolean {
  if (conversation.controlMode !== 'HUMAN') return false
  const explicit = conversation.expiresAt ? new Date(conversation.expiresAt).getTime() : Number.POSITIVE_INFINITY
  const updated = conversation.updatedAt
    ? new Date(conversation.updatedAt).getTime() + CHATBOT_POLICY.humanControlMs
    : Number.POSITIVE_INFINITY
  return Math.min(explicit, updated) <= now.getTime()
}

export function buildMediaNoticeReply(isAudio: boolean, audioAllowed: boolean): string {
  if (!isAudio) return MEDIA_NOTICE_REPLY
  return audioAllowed ? AUDIO_PENDING_CLUB_REPLY : AUDIO_DISABLED_REPLY
}

function clubStateFrom(types: string[], hasCustomer: boolean): ClubStateSnapshot {
  const has = (type: string) => types.includes(type)
  return {
    hasCustomer,
    pendingName: has('AWAITING_NAME'),
    pendingCedula: has('AWAITING_CEDULA'),
    pendingBranch: has('BRANCH_SELECTION'),
    pendingCoach: has('EVAL_SELECT_COACH'),
    pendingStars: has('EVAL_WAITING_STARS'),
    pendingComment: has('EVAL_WAITING_COMMENT'),
    pendingPlan: has('PLAN_SELECTION'),
    controlledByHuman: false,
    privacyHold: false,
  }
}

function isUniqueConflict(error: unknown): boolean {
  return (error as { code?: string })?.code === 'P2002'
}

/**
 * Punto de decisión previo al alta de socios en el webhook de Club.
 * Si el chatbot no está activado para la empresa/instancia, devuelve stop=false
 * y el webhook sigue exactamente con el flujo de fidelización existente.
 */
export async function routeIncomingMessageToChatbot(
  input: ChatbotIngressInput
): Promise<ChatbotIngressResult> {
  if (!input.instanceName) return { stop: false }

  let integration: {
    tenantId: string
    enabled: boolean
    textEnabled: boolean
    audioEnabled: boolean
    activationVersion: number
  } | null
  try {
    const row = await prisma.chatbotIntegration.findUnique({
      where: { evolutionInstanceName: input.instanceName },
      select: {
        tenantId: true,
        enabled: true,
        textEnabled: true,
        audioEnabled: true,
        activationVersion: true,
      },
    })
    integration = row && row.tenantId === input.tenantId ? row : null
  } catch (error) {
    // Si la tabla nueva no está disponible, Club debe seguir funcionando.
    console.error('No se pudo consultar integración de chatbot; continúa Club:', (error as Error).message)
    return { stop: false }
  }

  const audioAllowed = Boolean(input.isAudio && integration?.audioEnabled)
  if (
    !integration ||
    !integration.enabled ||
    (!integration.textEnabled && !audioAllowed)
  ) {
    return { stop: false }
  }

  // Barrera extra para el piloto: si existe allowlist, solo esos slugs pueden usar el bot.
  const allowlist = (process.env.CHATBOT_INGRESS_TENANT_SLUGS || '')
    .split(',')
    .map((slug) => slug.trim().toLowerCase())
    .filter(Boolean)
  if (allowlist.length > 0 && !allowlist.includes(input.tenantSlug.toLowerCase())) {
    return { stop: false }
  }

  const db = getChatbotDb()
  const isAdminPhone = await isAuthorizedAdminPhone(db, input.tenantId, input.phone)

  let clubState: ClubStateSnapshot
  let existingCustomer: Awaited<ReturnType<typeof lookupCustomerReadOnly>> = null
  try {
    const [types, customer] = await Promise.all([
      getActiveClubStateTypesReadOnly(input.tenantId, input.phone),
      lookupCustomerReadOnly(input.tenantId, input.phone),
    ])
    existingCustomer = customer
    clubState = clubStateFrom(types, Boolean(customer))
  } catch (error) {
    console.error('No se pudo leer estado de Club para clasificar:', (error as Error).message)
    return { stop: true, status: 'chatbot_contingency' }
  }

  const classifiedRoute = classifyIncomingMessage({
    text: input.text,
    hasMedia: input.hasMedia,
    isAudio: Boolean(input.isAudio),
    audioEnabled: audioAllowed,
    clubState,
  })
  // El número autorizado se usa como número de pruebas: el texto pasa por el bot (salvo QR de Club).
  // Si pertenece a un cliente registrado con cédula, se le aplican privacidad/atención humana normalmente.
  const adminBypass = adminPhoneSkipsPrivacyGate(isAdminPhone, existingCustomer)
  const enrollmentFlowResponse = isEnrollmentFlowMarker(input.text)
  const initialRoute: IngressRoute = enrollmentFlowResponse
    ? 'bot'
    : adminBypass && !input.hasMedia && classifiedRoute !== 'club'
      ? 'bot'
      : classifiedRoute

  // Comandos y respuestas esperadas de Club siguen su flujo original sin cambios.
  if (initialRoute === 'club') return { stop: false }

  if (!input.messageId) {
    return { stop: true, status: 'ignored_missing_id' }
  }

  let conversationKey: string
  try {
    conversationKey = buildConversationKey(input.tenantId, input.instanceName, input.phone)
  } catch (error) {
    console.error('Configuración de chatbot incompleta:', (error as Error).message)
    return { stop: true, status: 'chatbot_not_configured' }
  }

  if (isAdminPhone && !input.hasMedia) {
    const adminCommand = parseAdminCommand(input.text)
    if (adminCommand) {
      return executeIngressAdminCommand(db, input, conversationKey, adminCommand)
    }
  }

  const conversationWhere = {
    tenantId_instanceName_conversationKey: {
      tenantId: input.tenantId,
      instanceName: input.instanceName,
      conversationKey,
    },
  }

  let route: IngressRoute = initialRoute
  const resetRequested = isResetCommand(input.text)
  const now = new Date()
  let humanModeActive = false
  if (!adminBypass) {
    try {
      const conversation = await db.chatbotConversation.findUnique({ where: conversationWhere })
      if (conversation && conversation.controlMode === 'HUMAN') {
        if (!isHumanConversationExpired(conversation, now)) {
          humanModeActive = true
        }
        // Si expiró, se trata como BOT y enqueueBotMessage devuelve la conversación a BOT.
      } else if (conversation && conversation.controlMode !== 'BOT') {
        const workerManaged =
          conversation.controlMode === 'PRIVACY_PENDING' || conversation.controlMode === 'PRIVACY_CONFIRM'
        if (!workerManaged) {
          // /reset puede devolver el control desde atención humana, pero nunca
          // borra ni sale de una retención de privacidad. Una solicitud explícita
          // de privacidad siempre pasa a PRIVACY_HOLD aunque esté en HUMAN.
          if (!resetRequested || conversation.controlMode === 'PRIVACY_HOLD') {
            route =
              initialRoute === 'privacy' || conversation.controlMode === 'PRIVACY_HOLD'
                ? 'privacy'
                : 'human'
          }
        }
      }
    } catch (error) {
      console.error('No se pudo leer conversación del chatbot:', (error as Error).message)
      return { stop: true, status: 'chatbot_contingency' }
    }
  }

  if (humanModeActive && !resetRequested) {
    return recordHumanWaiting(db, input, conversationKey)
  }
  if (route === 'privacy' || route === 'human') {
    return recordHandoff(db, input, conversationKey, route, conversationWhere)
  }
  if (route === 'media') {
    // Si la pre-inscripción está esperando el comprobante de transferencia, la imagen/documento
    // se envía al bot para completar el registro en lugar de responder el aviso de multimedia.
    if (!input.isAudio) {
      const enrollmentDraft = await db.chatbotEnrollmentDraft
        .findUnique({
          where: {
            tenantId_conversationKey: {
              tenantId: input.tenantId,
              conversationKey,
            },
          },
          select: { step: true },
        })
        .catch(() => null)
      if (enrollmentDraft?.step === 'CAPTURA') {
        return enqueueBotMessage(db, input, integration, conversationKey, conversationWhere, adminBypass, true)
      }
    }
    return recordMediaNotice(db, input, conversationKey, audioAllowed)
  }

  // Los números nuevos que escriben al bot se registran como lead (nombre + teléfono, sin cédula).
  // El número autorizado es interno de pruebas: nunca se registra como socio/lead.
  if (!adminBypass && !existingCustomer && (route === 'bot' || route === 'audio')) {
    try {
      await createLeadCustomerIfMissing({
        tenantId: input.tenantId,
        phone: input.phone,
        name: input.senderName ?? null,
      })
    } catch (error) {
      console.error('No se pudo registrar lead del chatbot:', (error as Error).message)
    }
  }

  return enqueueBotMessage(db, input, integration, conversationKey, conversationWhere, adminBypass)
}

type ChatbotDb = ReturnType<typeof getChatbotDb>
type ConversationWhere = {
  tenantId_instanceName_conversationKey: {
    tenantId: string
    instanceName: string
    conversationKey: string
  }
}

async function recordMediaNotice(
  db: ChatbotDb,
  input: ChatbotIngressInput,
  conversationKey: string,
  audioAllowed: boolean
): Promise<ChatbotIngressResult> {
  const replyText = buildMediaNoticeReply(Boolean(input.isAudio), audioAllowed)
  try {
    await db.chatbotInboundEvent.create({
      data: {
        tenantId: input.tenantId,
        instanceName: input.instanceName!,
        messageId: input.messageId!,
        conversationKey,
        remoteJid: input.remoteJid,
        route: 'media',
        text: null,
        status: 'NOTICED',
      },
    })
  } catch (error) {
    if (isUniqueConflict(error)) return { stop: true, status: 'duplicate' }
    console.error('No se pudo registrar el aviso de multimedia del chatbot:', (error as Error).message)
    return { stop: true, status: 'media_notice_failed' }
  }
  // Aviso fijo sin IA y sin cambiar el modo de la conversación: el bot sigue disponible.
  try {
    await deliverFixedReply(db, input, conversationKey, replyText, 'chatbot-media')
  } catch (error) {
    console.error('No se pudo enviar el aviso de multimedia del chatbot:', (error as Error).message)
  }
  return { stop: true, status: 'media_noticed' }
}

async function executeIngressAdminCommand(
  db: ChatbotDb,
  input: ChatbotIngressInput,
  conversationKey: string,
  command: AdminCommand
): Promise<ChatbotIngressResult> {
  try {
    await db.chatbotInboundEvent.create({
      data: {
        tenantId: input.tenantId,
        instanceName: input.instanceName!,
        messageId: input.messageId!,
        conversationKey,
        remoteJid: input.remoteJid,
        route: 'admin',
        text: input.text.slice(0, CHATBOT_POLICY.maxIncomingTextLength) || null,
        status: 'PROCESSED',
      },
    })
  } catch (error) {
    if (isUniqueConflict(error)) return { stop: true, status: 'duplicate' }
    console.error('No se pudo registrar el comando del número autorizado:', (error as Error).message)
    return { stop: true, status: 'admin_command_failed' }
  }

  try {
    const result = await executeAdminCommand({
      db,
      tenantId: input.tenantId,
      command,
      now: new Date(),
    })
    if (result.audit) {
      const correctionId =
        typeof result.audit.metadata.correctionId === 'string'
          ? result.audit.metadata.correctionId
          : null
      await recordAudit({
        tenantId: input.tenantId,
        actor: { type: 'SYSTEM', id: null, role: 'CHATBOT_ADMIN' },
        branchId: null,
        action: result.audit.action,
        entityType: 'ChatbotCorrection',
        entityId: correctionId,
        metadata: result.audit.metadata,
      })
    }
    await deliverFixedReply(db, input, conversationKey, result.reply, 'chatbot-admin')
    return { stop: true, status: result.status }
  } catch (error) {
    console.error('No se pudo ejecutar el comando del número autorizado:', (error as Error).message)
    try {
      await deliverFixedReply(
        db,
        input,
        conversationKey,
        'No pude ejecutar el comando en este momento. Intenta de nuevo.',
        'chatbot-admin-error'
      )
    } catch {
      // Sin respuesta fija si también falla el envío.
    }
    return { stop: true, status: 'admin_command_failed' }
  }
}

async function recordHumanWaiting(
  db: ChatbotDb,
  input: ChatbotIngressInput,
  conversationKey: string
): Promise<ChatbotIngressResult> {
  try {
    await db.chatbotInboundEvent.create({
      data: {
        tenantId: input.tenantId,
        instanceName: input.instanceName!,
        messageId: input.messageId!,
        conversationKey,
        remoteJid: input.remoteJid,
        route: 'human',
        text: input.text.slice(0, CHATBOT_POLICY.maxIncomingTextLength) || null,
        status: 'HANDOFF',
      },
    })
  } catch (error) {
    if (isUniqueConflict(error)) return { stop: true, status: 'duplicate' }
    console.error('No se pudo registrar el mensaje en atención humana:', (error as Error).message)
    return { stop: true, status: 'human_waiting_failed' }
  }
  // El bot queda en silencio mientras una persona tiene el control.
  return { stop: true, status: 'human_waiting' }
}

async function recordHandoff(
  db: ChatbotDb,
  input: ChatbotIngressInput,
  conversationKey: string,
  route: 'privacy' | 'human',
  conversationWhere: ConversationWhere
): Promise<ChatbotIngressResult> {
  const status = route === 'privacy' ? 'privacy_handoff' : 'human_handoff'
  const controlMode = route === 'privacy' ? 'PRIVACY_HOLD' : 'HUMAN'
  let replyText = route === 'privacy' ? PRIVACY_REPLY : HUMAN_REPLY
  let replyInteractive: ZernioInteractivePayload | null = null
  if (route === 'privacy') {
    // Cliente con cédula en retención de privacidad: ofrecer re-autorizar para volver a conversar.
    try {
      const invite = await issuePrivacyReactivationInvite({ tenantId: input.tenantId, phone: input.phone })
      if (invite) {
        replyText = `${PRIVACY_REPLY}\n\n${PRIVACY_REACTIVATION_HINT}`
        replyInteractive = buildPrivacyReactivateCta(invite.url)
      }
    } catch (error) {
      console.error('No se pudo emitir el aviso para reactivar el chat:', (error as Error).message)
    }
  }
  const humanUntil = humanControlUntil(new Date())
  try {
    let newlyHandedOff = false
    await db.$transaction(async (tx) => {
      await tx.chatbotInboundEvent.create({
        data: {
          tenantId: input.tenantId,
          instanceName: input.instanceName!,
          messageId: input.messageId!,
          conversationKey,
          remoteJid: input.remoteJid,
          route,
          text: input.text.slice(0, CHATBOT_POLICY.maxIncomingTextLength) || null,
          status: 'HANDOFF',
        },
      })
      const conversation = await tx.chatbotConversation.findUnique({ where: conversationWhere })
      newlyHandedOff = conversation?.controlMode !== controlMode
      if (conversation) {
        await tx.chatbotConversation.update({
          where: conversationWhere,
          data:
            controlMode === 'PRIVACY_HOLD'
              ? {
                  controlMode,
                  remoteJid: input.remoteJid,
                  history: [],
                  sessionVersion: { increment: 1 },
                  lastCommercialInboundAt: null,
                  expiresAt: null,
                }
              : { controlMode, remoteJid: input.remoteJid, expiresAt: humanUntil },
        })
      } else {
        await tx.chatbotConversation.create({
          data: {
            tenantId: input.tenantId,
            instanceName: input.instanceName!,
            conversationKey,
            remoteJid: input.remoteJid,
            controlMode,
            history: [],
            ...(controlMode === 'HUMAN' ? { expiresAt: humanUntil } : {}),
          },
        })
      }
    })
    if (newlyHandedOff) {
      await logChatbotIncident(
        {
          tenantId: input.tenantId,
          instanceName: input.instanceName!,
          conversationKey,
          remoteJid: input.remoteJid,
          kind: route === 'privacy' ? 'HANDOFF_PRIVACY' : 'HANDOFF_HUMAN',
          reason: route === 'privacy' ? 'ingress_privacidad' : 'ingress_humano',
          summary:
            route === 'privacy'
              ? 'Derivación a privacidad desde la entrada del mensaje (sin IA).'
              : 'Derivación a atención humana desde la entrada del mensaje (sin IA).',
          userMessage: input.text,
          details: { handoffMode: controlMode, handoffSource: 'ingress' },
        },
        db
      )
    }
    // Acuse fijo del servidor (sin IA y sin contenido sensible) para que la persona no quede en silencio.
    try {
      await deliverFixedReply(db, input, conversationKey, replyText, 'chatbot-handoff', replyInteractive)
    } catch (error) {
      console.error('No se pudo enviar acuse de derivación del chatbot:', (error as Error).message)
    }
    return { stop: true, status }
  } catch (error) {
    if (isUniqueConflict(error)) return { stop: true, status: 'duplicate' }
    console.error('No se pudo registrar la derivación del chatbot:', (error as Error).message)
    // No crear socio por defecto aunque falle la persistencia del handoff.
    return { stop: true, status }
  }
}

/**
 * Detecta un mensaje saliente escrito por una persona desde el WhatsApp del negocio
 * (no enviado por el bot) y le cede el control de esa conversación por 1 hora.
 */
export async function registerOutgoingHumanMessage(input: {
  instanceName: string | null
  remoteJid: string
  messageId: string | null
  now?: Date
}): Promise<boolean> {
  if (!input.instanceName || !input.remoteJid || input.remoteJid.includes('@g.us')) return false
  const phone = extractPhoneFromRemoteJid(input.remoteJid)
  if (!phone) return false
  let integration: { tenantId: string; enabled: boolean } | null = null
  try {
    integration = await prisma.chatbotIntegration.findUnique({
      where: { evolutionInstanceName: input.instanceName },
      select: { tenantId: true, enabled: true },
    })
  } catch {
    return false
  }
  if (!integration || !integration.enabled) return false

  let conversationKey: string
  try {
    conversationKey = buildConversationKey(integration.tenantId, input.instanceName, phone)
  } catch {
    return false
  }

  const db = getChatbotDb()
  const now = input.now ?? new Date()
  if (input.messageId) {
    const ownOutbox = await db.chatbotOutbox.findFirst({
      where: {
        tenantId: integration.tenantId,
        instanceName: input.instanceName,
        evolutionMessageId: input.messageId,
      },
      select: { id: true },
    })
    if (ownOutbox) return false
  }

  const conversationWhere = {
    tenantId_instanceName_conversationKey: {
      tenantId: integration.tenantId,
      instanceName: input.instanceName,
      conversationKey,
    },
  }
  const existing = await db.chatbotConversation.findUnique({ where: conversationWhere })
  if (
    existing &&
    (existing.controlMode === 'PRIVACY_HOLD' ||
      existing.controlMode === 'PRIVACY_PENDING' ||
      existing.controlMode === 'PRIVACY_CONFIRM')
  ) {
    return false
  }

  const expiresAt = humanControlUntil(now)
  if (existing) {
    await db.chatbotConversation.update({
      where: conversationWhere,
      data: {
        controlMode: 'HUMAN',
        expiresAt,
        lastCommercialInboundAt: null,
        sessionVersion: { increment: 1 },
      },
    })
  } else {
    await db.chatbotConversation.create({
      data: {
        tenantId: integration.tenantId,
        instanceName: input.instanceName,
        conversationKey,
        remoteJid: input.remoteJid,
        controlMode: 'HUMAN',
        history: [],
        expiresAt,
      },
    })
  }
  // Cancela respuestas del bot que estuvieran en cola para no pisar a la persona.
  await db.chatbotBatch
    .deleteMany({
      where: {
        tenantId: integration.tenantId,
        instanceName: input.instanceName,
        conversationKey,
      },
    })
    .catch(() => null)
  return true
}

async function deliverFixedReply(
  db: ChatbotDb,
  input: ChatbotIngressInput,
  conversationKey: string,
  text: string,
  idempotencyPrefix: string,
  interactive?: ZernioInteractivePayload | null
): Promise<void> {
  const idempotencyKey = createHash('sha256')
    .update(`${idempotencyPrefix}:${input.messageId}`)
    .digest('hex')
  let outbox = await db.chatbotOutbox.findUnique({ where: { idempotencyKey } })
  if (!outbox) {
    try {
      outbox = await db.chatbotOutbox.create({
        data: {
          tenantId: input.tenantId,
          instanceName: input.instanceName!,
          conversationKey,
          remoteJid: input.remoteJid,
          text,
          status: 'PENDING',
          idempotencyKey,
        },
      })
    } catch (error) {
      if (isUniqueConflict(error)) {
        outbox = await db.chatbotOutbox.findUnique({ where: { idempotencyKey } })
      } else {
        throw error
      }
    }
  }
  if (!outbox || outbox.status !== 'PENDING' || process.env.CHATBOT_SEND_ENABLED !== 'true') return

  const zernioTarget = parseZernioRemoteJid(input.remoteJid)
  const sent =
    interactive && zernioTarget
      ? await sendInteractiveViaZernio({
          conversationId: zernioTarget.conversationId,
          interactive,
          fallbackText: outbox.text,
        })
      : await sendTextViaEvolution({
          tenantId: input.tenantId,
          instanceName: input.instanceName!,
          phone: input.phone,
          text: outbox.text,
          remoteJid: input.remoteJid,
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

async function enqueueBotMessage(
  db: ChatbotDb,
  input: ChatbotIngressInput,
  integration: { activationVersion: number },
  conversationKey: string,
  conversationWhere: ConversationWhere,
  isAdminPhone = false,
  asEnrollmentCapture = false
): Promise<ChatbotIngressResult> {
  const now = new Date()
  const debounce = input.hasMedia ? CHATBOT_POLICY.mediaDebounceMs : CHATBOT_POLICY.textDebounceMs
  const dueAt = new Date(now.getTime() + debounce)
  const maxWaitAt = new Date(now.getTime() + CHATBOT_POLICY.maxBatchWaitMs)
  const expiresAt = new Date(now.getTime() + CHATBOT_POLICY.memoryMs)
  const text = input.text.slice(0, CHATBOT_POLICY.maxIncomingTextLength)
  // Para audio el lote guarda una referencia técnica (no el audio ni el base64).
  // Para la captura de transferencia se guarda solo un marcador técnico, sin la imagen.
  const part = input.isAudio
    ? encodeAudioMarker({
        messageId: input.messageId!,
        mimeType: input.audioMimeType?.slice(0, 100) ?? null,
        ...(input.audioMediaUrl ? { mediaUrl: input.audioMediaUrl.slice(0, 1000) } : {}),
      })
    : asEnrollmentCapture
      ? ENROLLMENT_CAPTURE_MARKER
      : text
  const resetRequested = !input.isAudio && isResetCommand(input.text)

  try {
    return await db.$transaction(async (tx) => {
      await tx.chatbotInboundEvent.create({
        data: {
          tenantId: input.tenantId,
          instanceName: input.instanceName!,
          messageId: input.messageId!,
          conversationKey,
          remoteJid: input.remoteJid,
          route: 'bot',
          text: input.isAudio ? null : asEnrollmentCapture ? ENROLLMENT_CAPTURE_MARKER : text,
          status: 'QUEUED',
        },
      })

      const conversation = await tx.chatbotConversation.findUnique({ where: conversationWhere })
      let sessionExpired = false
      let humanExpired = false
      let adminResetToBot = false
      if (conversation) {
        const workerManaged =
          conversation.controlMode === 'PRIVACY_PENDING' || conversation.controlMode === 'PRIVACY_CONFIRM'
        humanExpired =
          conversation.controlMode === 'HUMAN' && isHumanConversationExpired(conversation, now)
        adminResetToBot = isAdminPhone && conversation.controlMode !== 'BOT'
        if (
          !isAdminPhone &&
          conversation.controlMode !== 'BOT' &&
          !workerManaged &&
          !humanExpired &&
          (!resetRequested || conversation.controlMode === 'PRIVACY_HOLD')
        ) {
          return { stop: true, status: conversation.controlMode === 'PRIVACY_HOLD' ? 'privacy_handoff' : 'human_handoff' }
        }
        // A las 720 h la sesión vencida se ignora: se limpia historial y resumen antes de continuar.
        sessionExpired = Boolean(
          conversation.controlMode === 'BOT' &&
            conversation.expiresAt &&
            new Date(conversation.expiresAt).getTime() <= now.getTime()
        )
        const clearSession = resetRequested || sessionExpired || humanExpired || adminResetToBot
        // Solo un entrante comercial válido renueva los 720 h.
        await tx.chatbotConversation.update({
          where: conversationWhere,
          data: {
            lastCommercialInboundAt: now,
            expiresAt,
            ...(clearSession ? { controlMode: 'BOT', history: [] } : {}),
            ...(sessionExpired || humanExpired || adminResetToBot
              ? { summary: ChatbotPrisma.JsonNull, summaryUpdatedAt: null, sessionVersion: { increment: 1 } }
              : {}),
          },
        })
      } else {
        await tx.chatbotConversation.create({
          data: {
            tenantId: input.tenantId,
            instanceName: input.instanceName!,
            conversationKey,
            remoteJid: input.remoteJid,
            controlMode: 'BOT',
            history: [],
            lastCommercialInboundAt: now,
            expiresAt,
          },
        })
      }

      const batch = await tx.chatbotBatch.findUnique({ where: conversationWhere })
      if (!resetRequested && !sessionExpired && !humanExpired && !adminResetToBot && batch && batch.activationVersion === integration.activationVersion && batch.status === 'PENDING') {
        const oldParts = Array.isArray(batch.parts) ? (batch.parts as string[]) : []
        await tx.chatbotBatch.update({
          where: conversationWhere,
          data: {
            parts: [...oldParts, part],
            dueAt: new Date(Math.min(maxWaitAt.getTime(), Math.max(new Date(batch.dueAt).getTime(), dueAt.getTime()))),
          },
        })
      } else {
        // /reset reemplaza cualquier lote pendiente para no arrastrar mensajes anteriores.
        await tx.chatbotBatch.upsert({
          where: conversationWhere,
          update: {
            remoteJid: input.remoteJid,
            parts: [part],
            status: 'PENDING',
            activationVersion: integration.activationVersion,
            startedAt: now,
            dueAt,
            maxWaitAt,
            lockedAt: null,
            lockedBy: null,
          },
          create: {
            tenantId: input.tenantId,
            instanceName: input.instanceName!,
            conversationKey,
            remoteJid: input.remoteJid,
            parts: [part],
            status: 'PENDING',
            activationVersion: integration.activationVersion,
            startedAt: now,
            dueAt,
            maxWaitAt,
          },
        })
      }

      return { stop: true, status: 'queued_for_bot' }
    })
  } catch (error) {
    if (isUniqueConflict(error)) return { stop: true, status: 'duplicate' }
    console.error('No se pudo encolar el mensaje del chatbot:', (error as Error).message)
    // No continuar hacia Club ni crear un socio por defecto.
    return { stop: true, status: 'chatbot_contingency' }
  }
}
