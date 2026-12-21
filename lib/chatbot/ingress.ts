import { createHash, createHmac } from 'node:crypto'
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
import { HUMAN_REPLY, PRIVACY_REPLY } from './tools'
import { sendTextViaEvolution } from './evolution-send'
import { encodeAudioMarker } from './audio'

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

export function buildMediaNoticeReply(isAudio: boolean, audioAllowed: boolean): string {
  if (!isAudio) return MEDIA_NOTICE_REPLY
  return audioAllowed ? AUDIO_PENDING_CLUB_REPLY : AUDIO_DISABLED_REPLY
}

function conversationSecret(): string {
  const secret = process.env.CHATBOT_CONVERSATION_SECRET?.trim()
  if (!secret || secret.length < 32) {
    throw new Error('CHATBOT_CONVERSATION_SECRET no configurado (mínimo 32 caracteres)')
  }
  return secret
}

export function buildConversationKey(tenantId: string, instanceName: string, phone: string): string {
  return createHmac('sha256', conversationSecret())
    .update(JSON.stringify([tenantId, instanceName, phone]))
    .digest('hex')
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

  const initialRoute = classifyIncomingMessage({
    text: input.text,
    hasMedia: input.hasMedia,
    isAudio: Boolean(input.isAudio),
    audioEnabled: audioAllowed,
    clubState,
  })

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

  const db = getChatbotDb()
  const conversationWhere = {
    tenantId_instanceName_conversationKey: {
      tenantId: input.tenantId,
      instanceName: input.instanceName,
      conversationKey,
    },
  }

  let route: IngressRoute = initialRoute
  const resetRequested = isResetCommand(input.text)
  try {
    const conversation = await db.chatbotConversation.findUnique({ where: conversationWhere })
    if (conversation && conversation.controlMode !== 'BOT') {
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

  if (route === 'privacy' || route === 'human') {
    return recordHandoff(db, input, conversationKey, route, conversationWhere)
  }
  if (route === 'media') {
    return recordMediaNotice(db, input, conversationKey, audioAllowed)
  }

  // Los números nuevos que escriben al bot se registran como lead (nombre + teléfono, sin cédula).
  if (!existingCustomer && (route === 'bot' || route === 'audio')) {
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

  return enqueueBotMessage(db, input, integration, conversationKey, conversationWhere)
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

async function recordHandoff(
  db: ChatbotDb,
  input: ChatbotIngressInput,
  conversationKey: string,
  route: 'privacy' | 'human',
  conversationWhere: ConversationWhere
): Promise<ChatbotIngressResult> {
  const status = route === 'privacy' ? 'privacy_handoff' : 'human_handoff'
  const controlMode = route === 'privacy' ? 'PRIVACY_HOLD' : 'HUMAN'
  const replyText = route === 'privacy' ? PRIVACY_REPLY : HUMAN_REPLY
  try {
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
      if (conversation) {
        await tx.chatbotConversation.update({
          where: conversationWhere,
          data:
            controlMode === 'PRIVACY_HOLD'
              ? {
                  controlMode,
                  history: [],
                  sessionVersion: { increment: 1 },
                  lastCommercialInboundAt: null,
                  expiresAt: null,
                }
              : { controlMode },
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
          },
        })
      }
    })
    // Acuse fijo del servidor (sin IA y sin contenido sensible) para que la persona no quede en silencio.
    try {
      await deliverFixedReply(db, input, conversationKey, replyText, 'chatbot-handoff')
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

async function deliverFixedReply(
  db: ChatbotDb,
  input: ChatbotIngressInput,
  conversationKey: string,
  text: string,
  idempotencyPrefix: string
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

  const sent = await sendTextViaEvolution({
    tenantId: input.tenantId,
    instanceName: input.instanceName!,
    phone: input.phone,
    text: outbox.text,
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
  conversationWhere: ConversationWhere
): Promise<ChatbotIngressResult> {
  const now = new Date()
  const debounce = input.hasMedia ? CHATBOT_POLICY.mediaDebounceMs : CHATBOT_POLICY.textDebounceMs
  const dueAt = new Date(now.getTime() + debounce)
  const maxWaitAt = new Date(now.getTime() + CHATBOT_POLICY.maxBatchWaitMs)
  const expiresAt = new Date(now.getTime() + CHATBOT_POLICY.memoryMs)
  const text = input.text.slice(0, CHATBOT_POLICY.maxIncomingTextLength)
  // Para audio el lote guarda una referencia técnica (no el audio ni el base64).
  const part = input.isAudio
    ? encodeAudioMarker({
        messageId: input.messageId!,
        mimeType: input.audioMimeType?.slice(0, 100) ?? null,
      })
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
          text: input.isAudio ? null : text,
          status: 'QUEUED',
        },
      })

      const conversation = await tx.chatbotConversation.findUnique({ where: conversationWhere })
      let sessionExpired = false
      if (conversation) {
        const workerManaged =
          conversation.controlMode === 'PRIVACY_PENDING' || conversation.controlMode === 'PRIVACY_CONFIRM'
        if (
          conversation.controlMode !== 'BOT' &&
          !workerManaged &&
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
        // Solo un entrante comercial válido renueva los 720 h.
        await tx.chatbotConversation.update({
          where: conversationWhere,
          data: {
            lastCommercialInboundAt: now,
            expiresAt,
            ...(resetRequested || sessionExpired ? { controlMode: 'BOT', history: [] } : {}),
            ...(sessionExpired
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
      if (!resetRequested && !sessionExpired && batch && batch.activationVersion === integration.activationVersion && batch.status === 'PENDING') {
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
