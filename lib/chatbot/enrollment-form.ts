import { createHash, randomBytes } from 'node:crypto'
import { getChatbotDb } from './db'
import { sendTextViaEvolution } from './evolution-send'
import {
  getZernioWhatsAppPhoneForTenant,
  normalizePhoneDigits,
  parseZernioRemoteJid,
  sendInteractiveViaZernio,
  type ZernioInteractivePayload,
} from './zernio'

export const ENROLLMENT_FORM_PATH = '/preinscripcion'
export const ENROLLMENT_FORM_BODY =
  '📝 Completa tu pre-inscripción en este formulario rápido y toca Enviar.'
export const ENROLLMENT_FORM_CTA = '📝 Llenar formulario'
export const ENROLLMENT_FORM_TTL_MS = 24 * 60 * 60 * 1000
export const ENROLLMENT_FORM_TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/

const FORM_FIELDS = [
  'sede',
  'plan',
  'nombres',
  'apellidos',
  'cedula',
  'pago',
  'banco',
  'partner_nombres',
  'partner_apellidos',
  'partner_cedula',
] as const

function allowedFormUrl(raw: string): URL | null {
  try {
    const url = new URL(raw)
    if (url.username || url.password || url.hash) return null
    if (url.protocol === 'https:') return url
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)) return url
    return null
  } catch {
    return null
  }
}

/**
 * URL base del formulario web de pre-inscripción en la landing.
 * Usa CHATBOT_ENROLLMENT_FORM_URL si está definida; si no, la deriva del portal
 * de privacidad (mismo dominio, ruta /preinscripcion).
 */
export function resolveEnrollmentFormUrl(env: Record<string, string | undefined> = process.env): string | null {
  const explicit = (env.CHATBOT_ENROLLMENT_FORM_URL || '').trim()
  if (explicit) {
    const url = allowedFormUrl(explicit)
    if (!url) return null
    if (!url.search) return url.toString()
    url.search = ''
    return url.toString()
  }
  const privacyRaw = (env.CHATBOT_PRIVACY_PORTAL_URL || '').trim()
  if (!privacyRaw) return null
  const privacy = allowedFormUrl(privacyRaw)
  if (!privacy) return null
  const formUrl = new URL(privacy.toString())
  formUrl.pathname = ENROLLMENT_FORM_PATH
  formUrl.search = ''
  formUrl.hash = ''
  return formUrl.toString()
}

export function hashEnrollmentFormToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function buildEnrollmentFormUrl(baseUrl: string, token: string): string {
  const url = new URL(baseUrl)
  url.searchParams.set('t', token)
  return url.toString()
}

export function buildEnrollmentFormText(url: string): string {
  return `${ENROLLMENT_FORM_BODY}\n${url}`
}

export function buildEnrollmentWhatsAppReturnUrl(
  tenantSlug?: string | null,
  fallbackPhone?: string | null
): string | null {
  const fromSettings = normalizePhoneDigits(fallbackPhone || '')
  const phone =
    getZernioWhatsAppPhoneForTenant(tenantSlug) ||
    (/^[1-9]\d{7,14}$/.test(fromSettings) ? fromSettings : null)
  return phone ? `https://wa.me/${phone}` : null
}

export type EnrollmentFormDraftSource = {
  branchId: string | null
  planId: string | null
  nombres: string | null
  apellidos: string | null
  cedula: string | null
  partnerNombres?: string | null
  partnerApellidos?: string | null
  partnerCedula?: string | null
  paymentMethod: string | null
}

/** Datos ya conocidos de la conversación para precargar el formulario. */
export function buildEnrollmentFormPrefill(draft: EnrollmentFormDraftSource) {
  return {
    sede: draft.branchId ?? '',
    plan: draft.planId ?? '',
    nombres: draft.nombres ?? '',
    apellidos: draft.apellidos ?? '',
    cedula: draft.cedula ?? '',
    partnerNombres: draft.partnerNombres ?? '',
    partnerApellidos: draft.partnerApellidos ?? '',
    partnerCedula: draft.partnerCedula ?? '',
    pago:
      draft.paymentMethod === 'TRANSFER' || draft.paymentMethod === 'CASH'
        ? draft.paymentMethod
        : '',
  }
}

/** Toma solo los campos permitidos del formulario y los normaliza a texto. */
export function sanitizeEnrollmentFormData(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const input = raw as Record<string, unknown>
  const data: Record<string, string> = {}
  for (const key of FORM_FIELDS) {
    const value = input[key]
    if (typeof value === 'string') data[key] = value.trim().slice(0, 300)
    else if (typeof value === 'number' && Number.isFinite(value)) data[key] = String(value)
  }
  return data
}

/**
 * Emite un enlace personal (token de un solo uso) para el formulario web de
 * pre-inscripción de la conversación. Devuelve null si falta configurar la URL.
 */
export async function issueEnrollmentFormLink(input: {
  tenantId: string
  instanceName: string
  conversationKey: string
  remoteJid: string
  phone: string
  env?: Record<string, string | undefined>
}): Promise<{ url: string; linkId: string } | null> {
  const baseUrl = resolveEnrollmentFormUrl(input.env ?? process.env)
  if (!baseUrl) return null
  if (!input.tenantId || !input.conversationKey || !input.remoteJid || !input.phone) return null
  const db = getChatbotDb()
  const token = randomBytes(32).toString('base64url')
  const tokenHash = hashEnrollmentFormToken(token)
  const now = new Date()
  const expiresAt = new Date(now.getTime() + ENROLLMENT_FORM_TTL_MS)
  try {
    await db.chatbotEnrollmentFormLink
      .updateMany({
        where: { tenantId: input.tenantId, conversationKey: input.conversationKey, status: 'OPEN' },
        data: { status: 'EXPIRED' },
      })
      .catch(() => null)
    const link = await db.chatbotEnrollmentFormLink.create({
      data: {
        tenantId: input.tenantId,
        instanceName: input.instanceName,
        conversationKey: input.conversationKey,
        remoteJid: input.remoteJid,
        phone: input.phone,
        tokenHash,
        status: 'OPEN',
        expiresAt,
      },
      select: { id: true },
    })
    return { url: buildEnrollmentFormUrl(baseUrl, token), linkId: link.id }
  } catch (error) {
    console.error('No se pudo emitir el enlace del formulario de pre-inscripción:', (error as Error).message)
    return null
  }
}

/** Envía al chat el mensaje que sigue tras completar el formulario (y lo registra en outbox). */
export async function sendEnrollmentFormFollowup(input: {
  link: {
    id: string
    tenantId: string
    instanceName: string
    conversationKey: string
    remoteJid: string
    phone: string
  }
  text: string
  interactive?: ZernioInteractivePayload
  env?: Record<string, string | undefined>
}): Promise<void> {
  const db = getChatbotDb()
  const env = input.env ?? process.env
  const idempotencyKey = createHash('sha256')
    .update(`chatbot-enrollment-form:${input.link.id}`)
    .digest('hex')
  let outbox: { id: string; status: string } | null = await db.chatbotOutbox.findUnique({
    where: { idempotencyKey },
    select: { id: true, status: true },
  })
  if (!outbox) {
    try {
      outbox = await db.chatbotOutbox.create({
        data: {
          tenantId: input.link.tenantId,
          instanceName: input.link.instanceName,
          conversationKey: input.link.conversationKey,
          remoteJid: input.link.remoteJid,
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
  if (!outbox || outbox.status !== 'PENDING') return
  if (env.CHATBOT_SEND_ENABLED !== 'true') return

  const zernioTarget = parseZernioRemoteJid(input.link.remoteJid)
  const sent =
    input.interactive && zernioTarget
      ? await sendInteractiveViaZernio({
          conversationId: zernioTarget.conversationId,
          interactive: input.interactive,
          fallbackText: input.text,
        })
      : await sendTextViaEvolution({
          tenantId: input.link.tenantId,
          instanceName: input.link.instanceName,
          phone: input.link.phone,
          text: input.text,
          remoteJid: input.link.remoteJid,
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
  if (!sent.ok) {
    console.error('No se pudo enviar el mensaje siguiente de la pre-inscripción:', sent.error)
  }
}
