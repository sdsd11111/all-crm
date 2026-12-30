import { createHash, randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isValidCedula } from '@/lib/cedula'
import { getChatbotDb } from './db'
import { CHATBOT_POLICY } from './config'
import { ChatbotHttpError } from './errors'
import { sendTextViaEvolution, type EvolutionSendResult } from './evolution-send'
import { buildConversationKey } from './conversation-key'

export type PrivacyConsentStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN'
export type PrivacyDecision = 'ACCEPTED' | 'DECLINED'

export const PRIVACY_ACCEPTED_REPLY =
  'Listo, ya registramos tu autorización de privacidad. Gracias por confirmar.'
export const PRIVACY_DECLINED_REPLY =
  'No aceptaste el aviso de privacidad. Te derivamos con recepción para que una persona te ayude.'
export const PRIVACY_DELETE_CONFIRM_PROMPT =
  '¿Estás seguro de que quieres que eliminemos tus datos? Responde SÍ para confirmar o NO para cancelar.'
export const PRIVACY_DELETE_REGISTERED_REPLY =
  'Listo, eliminamos tus datos de privacidad de nuestro asistente (autorización, conversación y constancias). Conservamos tus datos de socio y fidelización (nombre, cédula y teléfono) y los registros contables por obligación legal. Si necesitas ayuda, recepción te atenderá.'
export const PRIVACY_DELETE_CANCELLED_REPLY =
  'Entendido, cancelamos la solicitud. Tus datos siguen registrados como antes.'

export function hashPrivacyToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function isPrivacyClient(customer: { cedula?: string | null } | null | undefined): boolean {
  return Boolean(customer && isValidCedula(customer.cedula))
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
  return `Para continuar chateando necesitamos tu autorización para tratar tus datos personales. Revisa y acepta o rechaza nuestro aviso de privacidad aquí: ${url}`
}

export function buildPrivacyEditMessage(url: string): string {
  return `Aquí tienes tu enlace personal para revisar o cambiar tus autorizaciones de privacidad (puedes desmarcar los usos que quieras y guardar los cambios): ${url}`
}

function normalizeConfirmationText(raw: string): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function classifyPrivacyConfirmation(raw: string): 'CONFIRM' | 'CANCEL' | 'UNKNOWN' {
  const text = normalizeConfirmationText(raw)
  if (!text) return 'UNKNOWN'
  if (/^(no|cancelar|cancela|mejor no|espera|no quiero|no gracias|detente)\b/.test(text)) return 'CANCEL'
  if (
    /^(si|sip|s|confirmo|confirmar|estoy seguro|adelante|borra|borrar|elimina|eliminar|de acuerdo|ok|okay)\b/.test(
      text
    ) ||
    text.startsWith('si ')
  ) {
    return 'CONFIRM'
  }
  return 'UNKNOWN'
}

/**
 * Detecta una petición explícita de dejar de usar o eliminar los datos del cliente.
 * Se usa como salvaguarda del servidor para clientes que ya aceptaron el aviso, de modo
 * que el flujo de confirmación no dependa de la elección de herramienta del modelo.
 */
export function isPrivacyDeletionRequest(raw: string): boolean {
  const text = normalizeConfirmationText(raw)
  if (!text) return false
  const target = '(?:mis datos(?: personales)?|mi informacion(?: personal)?)'
  const eraseVerb = '(?:borren|borra|borrar|borrenme|eliminen|elimina|eliminar|eliminenme|supriman|suprimir|quiten|quitar|retiren|retirar)'
  if (
    new RegExp(
      `\\b(?:ya no quiero|no quiero|no deseo)\\b.*\\b(?:usen|usar|utilicen|utilizar|traten|tratar|manejen|manejar)\\b.*\\b${target}\\b`
    ).test(text)
  ) {
    return true
  }
  if (new RegExp(`\\b(?:dejen de|deja de|no usen|no utilicen|no manejen|no traten)\\b.*\\b${target}\\b`).test(text)) {
    return true
  }
  if (new RegExp(`\\b${eraseVerb}\\b.*\\b(?:mis datos|mi informacion|todo)\\b`).test(text)) {
    return true
  }
  if (/\b(?:den de baja|dar de baja)\b.*\b(?:mis datos|mi informacion|proteccion de datos|consentimiento)\b/.test(text)) {
    return true
  }
  if (/\brevocar\b.*\b(?:consentimiento|autorizacion|mis datos)\b/.test(text)) {
    return true
  }
  return false
}

/**
 * Emite (o reemite) el enlace personalizado del aviso para un cliente existente.
 * Solo guarda el hash del token. Si el cliente ya aceptó o rechazó, no emite link.
 */
export async function issuePrivacyNoticeLink(input: {
  tenantId: string
  customerId: string
  env?: Record<string, string | undefined>
  /** Conserva el último mensaje pendiente cuando el cliente pide su enlace desde la web. */
  preservePendingMessage?: boolean
}): Promise<
  | { ok: true; message: string; noticeId: string; url: string }
  | { ok: false; reason: 'not_configured' | 'accepted' | 'declined' }
> {
  const env = input.env ?? process.env
  const baseUrl = resolvePrivacyPortalUrl(env)
  if (!baseUrl) return { ok: false, reason: 'not_configured' }

  const db = getChatbotDb()
  const existing = await db.chatbotPrivacyNotice.findUnique({
    where: { tenantId_customerId: { tenantId: input.tenantId, customerId: input.customerId } },
  })
  if (existing?.status === 'ACCEPTED') return { ok: false, reason: 'accepted' }
  if (existing?.status === 'DECLINED') return { ok: false, reason: 'declined' }
  const now = new Date()

  // Siempre se emite un enlace nuevo (token rotado): el cliente recibe la URL en cada mensaje
  // mientras su aviso siga pendiente y los enlaces anteriores dejan de ser válidos.
  const token = randomBytes(32).toString('base64url')
  const url = buildPrivacyNoticeUrl(baseUrl, token)
  const message = buildPrivacyNoticeMessage(url)
  const tokenHash = hashPrivacyToken(token)

  if (existing) {
    await db.chatbotPrivacyNotice.update({
      where: { id: existing.id },
      data: {
        tokenHash,
        status: 'PENDING',
        sentAt: now,
        respondedAt: null,
        withdrawnAt: null,
        ...(input.preservePendingMessage ? {} : { pendingMessage: null, pendingMessageAt: null }),
      },
    })
    return { ok: true, message, noticeId: existing.id, url }
  }

  const created = await db.chatbotPrivacyNotice.create({
    data: {
      tenantId: input.tenantId,
      customerId: input.customerId,
      tokenHash,
      status: 'PENDING',
      sentAt: now,
    },
    select: { id: true },
  })
  return { ok: true, message, noticeId: created.id, url }
}

/**
 * Emite un aviso nuevo para que un cliente con cédula que quedó en PRIVACY_HOLD
 * (por ejemplo, tras una baja de datos) pueda volver a autorizar y conversar con el asistente.
 * Devuelve null si no es cliente con cédula, si ya aceptó/rechazó o si falta el portal.
 */
export async function issuePrivacyReactivationInvite(input: {
  tenantId: string
  phone: string
  env?: Record<string, string | undefined>
}): Promise<{ url: string; noticeId: string } | null> {
  const phone = String(input.phone || '').replace(/[^0-9]/g, '')
  if (!phone) return null
  const customer = await prisma.customer.findFirst({
    where: { tenantId: input.tenantId, phone },
    select: { id: true, cedula: true },
  })
  if (!customer || !isPrivacyClient(customer)) return null
  const link = await issuePrivacyNoticeLink({
    tenantId: input.tenantId,
    customerId: customer.id,
    env: input.env,
  })
  return link.ok ? { url: link.url, noticeId: link.noticeId } : null
}

/**
 * Emite un enlace nuevo en modo edición para un cliente que ya aceptó el aviso.
 * Mantiene el estado ACCEPTED (el chat sigue normal) y rota el token: el enlace anterior deja de servir.
 */
export async function issuePrivacyEditLink(input: {
  tenantId: string
  customerId: string
  env?: Record<string, string | undefined>
}): Promise<
  | { ok: true; message: string; noticeId: string }
  | { ok: false; reason: 'not_configured' | 'not_accepted' }
> {
  const env = input.env ?? process.env
  const baseUrl = resolvePrivacyPortalUrl(env)
  if (!baseUrl) return { ok: false, reason: 'not_configured' }

  const db = getChatbotDb()
  const existing = await db.chatbotPrivacyNotice.findUnique({
    where: { tenantId_customerId: { tenantId: input.tenantId, customerId: input.customerId } },
  })
  if (!existing || existing.status !== 'ACCEPTED') return { ok: false, reason: 'not_accepted' }

  const token = randomBytes(32).toString('base64url')
  const url = buildPrivacyNoticeUrl(baseUrl, token)
  await db.chatbotPrivacyNotice.update({
    where: { id: existing.id },
    data: { tokenHash: hashPrivacyToken(token), sentAt: new Date() },
  })
  return { ok: true, message: buildPrivacyEditMessage(url), noticeId: existing.id }
}

export async function storePendingPrivacyMessage(
  tenantId: string,
  customerId: string,
  message: string,
  now = new Date()
): Promise<void> {
  const db = getChatbotDb()
  await db.chatbotPrivacyNotice.updateMany({
    where: { tenantId, customerId },
    data: {
      pendingMessage: message.trim().slice(0, CHATBOT_POLICY.maxIncomingTextLength * 4),
      pendingMessageAt: now,
    },
  })
}

export async function withdrawPrivacyConsent(
  tenantId: string,
  customerId: string,
  now = new Date()
): Promise<void> {
  const db = getChatbotDb()
  await db.chatbotPrivacyNotice.updateMany({
    where: { tenantId, customerId },
    data: {
      status: 'WITHDRAWN',
      withdrawnAt: now,
      pendingMessage: null,
      pendingMessageAt: null,
    },
  })
}

export async function recordPrivacyWithdrawalAudit(input: {
  tenantId: string
  customerId: string
  noticeVersion?: number | null
  now?: Date
  erasure?: Record<string, unknown> | null
}): Promise<void> {
  const now = input.now ?? new Date()
  await prisma.auditLog.create({
    data: {
      tenantId: input.tenantId,
      actorType: 'SYSTEM',
      actorId: null,
      actorRole: 'SYSTEM',
      branchId: null,
      action: 'PRIVACY_DELETION_COMPLETED',
      entityType: 'Customer',
      entityId: input.customerId,
      result: 'OK',
      metadata: {
        source: 'WHATSAPP_CHATBOT',
        noticeVersion: input.noticeVersion ?? null,
        completedAt: now.toISOString(),
        deleted: [
          'chatbot_history',
          'chatbot_consent',
          'chatbot_outbox',
          'chatbot_inbound_texts',
          'landing_privacy_responses',
        ],
        retainedClub: ['customer_name', 'customer_phone', 'customer_cedula', 'membership_history', 'wallet', 'evaluations'],
        retainedAnonymized: ['payments', 'audit_log'],
        erasure: (input.erasure ?? null) as Prisma.InputJsonValue,
      },
      createdAt: now,
    },
  })
}

async function deliverOutboxTextOnce(input: {
  tenantId: string
  instanceName: string
  conversationKey: string
  remoteJid: string
  phone: string
  text: string
  idempotencySeed: string
  send?: (input: { tenantId: string; instanceName: string; phone: string; text: string; remoteJid?: string }) => Promise<EvolutionSendResult>
  env?: Record<string, string | undefined>
}): Promise<'queued' | 'sent' | 'failed' | 'uncertain' | 'already'> {
  const db = getChatbotDb()
  const idempotencyKey = createHash('sha256').update(input.idempotencySeed).digest('hex')
  let outbox: { id: string; status: string; text?: string } | null = await db.chatbotOutbox.findUnique({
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
          remoteJid: input.remoteJid,
          text: input.text,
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
  if (!outbox || outbox.status !== 'PENDING') return 'already'
  const env = input.env ?? process.env
  if (env.CHATBOT_SEND_ENABLED !== 'true') return 'queued'

  const send = input.send ?? sendTextViaEvolution
  const sent = await send({
    tenantId: input.tenantId,
    instanceName: input.instanceName,
    phone: input.phone,
    text: input.text,
    remoteJid: input.remoteJid,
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
    return 'sent'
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
  return sent.uncertain ? 'uncertain' : 'failed'
}

export type ApplyPrivacyDecisionInput = {
  tenantId: string
  token: string
  decision: PrivacyDecision
  noticeVersion?: number | null
  now?: Date
  send?: (input: { tenantId: string; instanceName: string; phone: string; text: string; remoteJid?: string }) => Promise<EvolutionSendResult>
  env?: Record<string, string | undefined>
}

export type ApplyPrivacyDecisionResult = {
  alreadyResponded: boolean
  decision: PrivacyDecision | 'WITHDRAWN'
  status: PrivacyConsentStatus
  respondedAt: string | null
}

/**
 * Registra la decisión tomada en la página de privacidad y avisa a WhatsApp:
 * - ACCEPTED: confirma, devuelve la conversación a BOT y reprocesa el último mensaje pendiente.
 * - DECLINED: deriva a recepción (HUMAN) y cancela trabajos pendientes.
 */
export async function applyPrivacyDecision(input: ApplyPrivacyDecisionInput): Promise<ApplyPrivacyDecisionResult> {
  const db = getChatbotDb()
  const now = input.now ?? new Date()
  const tokenHash = hashPrivacyToken(input.token)
  const notice = await db.chatbotPrivacyNotice.findUnique({ where: { tokenHash } })
  if (!notice) {
    throw new ChatbotHttpError(404, 'Enlace de privacidad inválido o no disponible')
  }
  // El token pertenece a la empresa que emitió el aviso; la credencial del servidor
  // (p. ej. la landing) puede ser de otra integración y aun así validar el enlace.
  const tenantId = notice.tenantId
  if (notice.status !== 'PENDING') {
    const status = (notice.status as PrivacyConsentStatus) || 'PENDING'
    return {
      alreadyResponded: true,
      decision: status === 'ACCEPTED' ? 'ACCEPTED' : status === 'DECLINED' ? 'DECLINED' : 'WITHDRAWN',
      status,
      respondedAt: notice.respondedAt ? notice.respondedAt.toISOString() : null,
    }
  }

  const pendingMessage = (notice.pendingMessage || '').trim()
  await db.chatbotPrivacyNotice.update({
    where: { id: notice.id },
    data: {
      status: input.decision,
      respondedAt: now,
      noticeVersion: input.noticeVersion ?? notice.noticeVersion ?? null,
      pendingMessage: null,
      pendingMessageAt: null,
    },
  })

  const customer = await prisma.customer.findFirst({
    where: { id: notice.customerId, tenantId },
    select: { id: true, phone: true },
  })
  const integration = await prisma.chatbotIntegration.findFirst({
    where: { tenantId, enabled: true },
    select: { evolutionInstanceName: true, activationVersion: true },
  })

  if (customer && integration) {
    try {
      const phone = String(customer.phone || '').replace(/[^0-9]/g, '')
      const instanceName = integration.evolutionInstanceName
      const conversationKey = buildConversationKey(tenantId, instanceName, phone)
      const conversationScope = { tenantId, instanceName, conversationKey }
      const conversationWhere = {
        tenantId_instanceName_conversationKey: conversationScope,
      }
      // Conserva el destino real de la conversación (Zernio o Evolution); si no existe, usa el JID clásico.
      const existingConversation = await db.chatbotConversation
        .findUnique({ where: conversationWhere, select: { remoteJid: true } })
        .catch(() => null)
      const existingRemoteJid = existingConversation?.remoteJid?.trim() || ''
      let remoteJid =
        existingRemoteJid && !existingRemoteJid.startsWith('deleted:') ? existingRemoteJid : ''
      if (!remoteJid) {
        const lastInbound = await db.chatbotInboundEvent
          .findFirst({
            where: conversationScope,
            orderBy: { receivedAt: 'desc' },
            select: { remoteJid: true },
          })
          .catch(() => null)
        const lastRemoteJid = lastInbound?.remoteJid?.trim() || ''
        if (lastRemoteJid && !lastRemoteJid.startsWith('deleted:')) remoteJid = lastRemoteJid
      }
      if (!remoteJid) remoteJid = `${phone}@s.whatsapp.net`

      if (input.decision === 'ACCEPTED') {
        const expiresAt = pendingMessage
          ? new Date(now.getTime() + CHATBOT_POLICY.memoryMs)
          : null
        await db.chatbotConversation.upsert({
          where: conversationWhere,
          update: {
            controlMode: 'BOT',
            history: [],
            remoteJid,
            sessionVersion: { increment: 1 },
            lastCommercialInboundAt: pendingMessage ? now : null,
            expiresAt,
          },
          create: {
            ...conversationScope,
            remoteJid,
            controlMode: 'BOT',
            history: [],
            lastCommercialInboundAt: pendingMessage ? now : null,
            expiresAt,
          },
        })
        if (pendingMessage) {
          const maxWaitAt = new Date(now.getTime() + CHATBOT_POLICY.maxBatchWaitMs)
          await db.chatbotBatch.upsert({
            where: conversationWhere,
            update: {
              remoteJid,
              parts: [pendingMessage],
              status: 'PENDING',
              activationVersion: integration.activationVersion,
              startedAt: now,
              dueAt: now,
              maxWaitAt,
              lockedAt: null,
              lockedBy: null,
            },
            create: {
              ...conversationScope,
              remoteJid,
              parts: [pendingMessage],
              status: 'PENDING',
              activationVersion: integration.activationVersion,
              startedAt: now,
              dueAt: now,
              maxWaitAt,
            },
          })
        }
        await deliverOutboxTextOnce({
          tenantId,
          instanceName,
          conversationKey,
          remoteJid,
          phone,
          text: PRIVACY_ACCEPTED_REPLY,
          idempotencySeed: `chatbot-privacy-accepted:${tenantId}:${notice.id}`,
          send: input.send,
          env: input.env,
        })
      } else {
        await db.chatbotConversation.upsert({
          where: conversationWhere,
          update: {
            controlMode: 'HUMAN',
            history: [],
            remoteJid,
            sessionVersion: { increment: 1 },
            lastCommercialInboundAt: null,
            expiresAt: new Date(now.getTime() + CHATBOT_POLICY.humanControlMs),
          },
          create: {
            ...conversationScope,
            remoteJid,
            controlMode: 'HUMAN',
            history: [],
            expiresAt: new Date(now.getTime() + CHATBOT_POLICY.humanControlMs),
          },
        })
        await db.chatbotBatch.deleteMany({ where: conversationScope })
        await deliverOutboxTextOnce({
          tenantId,
          instanceName,
          conversationKey,
          remoteJid,
          phone,
          text: PRIVACY_DECLINED_REPLY,
          idempotencySeed: `chatbot-privacy-declined:${tenantId}:${notice.id}`,
          send: input.send,
          env: input.env,
        })
      }
    } catch (error) {
      // La decisión ya quedó guardada; no perderla si falla un efecto secundario.
      console.error('No se pudo completar el efecto de la decisión de privacidad:', (error as Error).message)
    }
  }

  return {
    alreadyResponded: false,
    decision: input.decision,
    status: input.decision,
    respondedAt: now.toISOString(),
  }
}
