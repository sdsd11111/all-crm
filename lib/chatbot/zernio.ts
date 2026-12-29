import { createHmac, timingSafeEqual } from 'node:crypto'

export const ZERNIO_REMOTE_JID_PREFIX = 'zernio:'
const DEFAULT_ZERNIO_API_URL = 'https://zernio.com/api/v1'

export type ZernioRemoteTarget = {
  phone: string
  conversationId: string
}

export type ZernioSendResult = {
  ok: boolean
  messageId?: string
  error?: string
  uncertain?: boolean
}

export type ZernioButtonItem = {
  id: string
  title: string
}

export type ZernioListRow = {
  id: string
  title: string
  description?: string
}

export type ZernioInteractivePayload =
  | {
      type: 'button'
      headerText?: string
      bodyText: string
      footerText?: string
      buttons: ZernioButtonItem[]
    }
  | {
      type: 'list'
      headerText?: string
      bodyText: string
      footerText?: string
      buttonLabel: string
      sectionTitle: string
      rows: ZernioListRow[]
    }
  | {
      type: 'cta_url'
      headerText?: string
      bodyText: string
      footerText?: string
      displayText: string
      url: string
    }

function truncateText(value: string, maxLength: number): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLength) return clean
  return `${clean.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`
}

export function normalizePhoneDigits(value: string): string {
  return value.replace(/[^0-9]/g, '')
}

/**
 * Codifica un destino de Zernio en el campo remoteJid existente sin requerir
 * migraciones en las tablas del chatbot.
 */
export function buildZernioRemoteJid(phone: string, conversationId: string): string {
  const digits = normalizePhoneDigits(phone)
  const cleanConvId = conversationId.trim()
  if (!digits || !cleanConvId) {
    throw new Error('Teléfono y conversationId son obligatorios para Zernio')
  }
  return `${ZERNIO_REMOTE_JID_PREFIX}${digits}:${cleanConvId}`
}

export function parseZernioRemoteJid(remoteJid?: string | null): ZernioRemoteTarget | null {
  if (!remoteJid || !remoteJid.startsWith(ZERNIO_REMOTE_JID_PREFIX)) {
    return null
  }
  const rest = remoteJid.slice(ZERNIO_REMOTE_JID_PREFIX.length)
  const sepIndex = rest.indexOf(':')
  if (sepIndex <= 0) return null
  const phone = normalizePhoneDigits(rest.slice(0, sepIndex))
  const conversationId = rest.slice(sepIndex + 1).trim()
  if (!phone || !conversationId) return null
  return { phone, conversationId }
}

export function extractPhoneFromRemoteJid(remoteJid?: string | null): string {
  if (!remoteJid) return ''
  const zernio = parseZernioRemoteJid(remoteJid)
  if (zernio) return zernio.phone
  return remoteJid.replace(/@s\.whatsapp\.net$/i, '').replace(/[^0-9]/g, '')
}

function safeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

/**
 * Verifica el header X-Zernio-Signature (HMAC-SHA256 del body crudo).
 * Soporta formatos hex (con o sin prefijo sha256=) y base64.
 */
export function verifyZernioWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): boolean {
  const cleanSecret = secret.trim()
  if (!cleanSecret || !signatureHeader) return false
  const received = signatureHeader.trim().replace(/^sha256=/i, '')
  if (!received) return false

  const hmacHex = createHmac('sha256', cleanSecret).update(rawBody, 'utf8').digest('hex')
  const hmacBase64 = createHmac('sha256', cleanSecret).update(rawBody, 'utf8').digest('base64')

  return (
    safeCompareStrings(received.toLowerCase(), hmacHex.toLowerCase()) ||
    safeCompareStrings(received, hmacBase64)
  )
}

export const DEFAULT_ZERNIO_ALLOWED_PHONE = '593983776219'

/**
 * Devuelve el número oficial conectado a Zernio para el tenant configurado
 * (ej. 593963410409 para titanus-gym) cuando ZERNIO_WHATSAPP_PHONE está definido.
 */
export function getZernioWhatsAppPhoneForTenant(tenantSlug?: string | null): string | null {
  const zernioPhone = normalizePhoneDigits(process.env.ZERNIO_WHATSAPP_PHONE || '')
  if (!zernioPhone) return null
  const configuredSlug = (process.env.ZERNIO_TENANT_SLUG || 'titanus-gym').trim().toLowerCase()
  if (!tenantSlug || tenantSlug.trim().toLowerCase() !== configuredSlug) return null
  return zernioPhone
}

/**
 * Verifica si el número entrante está habilitado para responder por Zernio.
 * Por defecto restringido al número de pruebas (+593 98 377 6219).
 */
export function isZernioPhoneAllowed(
  phone: string,
  allowedEnv: string | undefined = process.env.ZERNIO_ALLOWED_PHONES
): boolean {
  const cleanPhone = normalizePhoneDigits(phone)
  if (!cleanPhone) return false

  const rawList = allowedEnv === undefined ? DEFAULT_ZERNIO_ALLOWED_PHONE : allowedEnv
  const allowed = rawList
    .split(',')
    .map((item) => normalizePhoneDigits(item))
    .filter(Boolean)

  // "*" explícito permite cualquier número; vacío también usa el número de pruebas por seguridad.
  if (rawList.trim() === '*') return true
  if (allowed.length === 0) return cleanPhone === DEFAULT_ZERNIO_ALLOWED_PHONE
  return allowed.includes(cleanPhone)
}

/**
 * Normaliza respuestas de botones/listas nativas (ej: "club_choice:2" -> "2").
 */
export function normalizeZernioInteractiveInput(rawText: string): string {
  const trimmed = rawText.trim()
  const match = /^club_choice:(\d+)$/i.exec(trimmed)
  if (match) return match[1]
  return trimmed
}

export function buildZernioInteractiveObject(payload: ZernioInteractivePayload): Record<string, unknown> {
  const base: Record<string, unknown> = {
    type: payload.type,
    body: { text: truncateText(payload.bodyText, 1024) },
  }
  if (payload.headerText) {
    base.header = { type: 'text', text: truncateText(payload.headerText, 60) }
  }
  if (payload.footerText) {
    base.footer = { text: truncateText(payload.footerText, 60) }
  }

  if (payload.type === 'button') {
    base.action = {
      buttons: payload.buttons.slice(0, 3).map((btn) => ({
        type: 'reply',
        reply: {
          id: truncateText(btn.id, 256),
          title: truncateText(btn.title, 20),
        },
      })),
    }
    return base
  }

  if (payload.type === 'cta_url') {
    base.action = {
      name: 'cta_url',
      parameters: {
        display_text: truncateText(payload.displayText, 20),
        url: payload.url.trim(),
      },
    }
    return base
  }

  base.action = {
    button: truncateText(payload.buttonLabel, 20),
    sections: [
      {
        title: truncateText(payload.sectionTitle, 24),
        rows: payload.rows.slice(0, 10).map((row) => ({
          id: truncateText(row.id, 200),
          title: truncateText(row.title, 24),
          ...(row.description ? { description: truncateText(row.description, 72) } : {}),
        })),
      },
    ],
  }
  return base
}

async function postZernioInboxMessage(input: {
  conversationId: string
  payload: Record<string, unknown>
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  const apiKey = (input.apiKey || process.env.ZERNIO_API_KEY || '').trim()
  const accountId = (input.accountId || process.env.ZERNIO_ACCOUNT_ID || '').trim()
  const baseUrl = (process.env.ZERNIO_API_URL || DEFAULT_ZERNIO_API_URL).trim().replace(/\/$/, '')
  const conversationId = input.conversationId.trim()

  if (!apiKey || !accountId) {
    return { ok: false, error: 'ZERNIO_API_KEY o ZERNIO_ACCOUNT_ID no configurados' }
  }
  if (!conversationId) {
    return { ok: false, error: 'conversationId de Zernio requerido para enviar mensaje' }
  }

  try {
    const response = await fetch(
      `${baseUrl}/inbox/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accountId,
          ...input.payload,
        }),
      }
    )

    const data = (await response.json().catch(() => null)) as {
      id?: unknown
      message?: { id?: unknown; _id?: unknown }
      data?: { id?: unknown; _id?: unknown }
    } | null

    if (!response.ok) {
      return { ok: false, error: `Zernio respondió ${response.status}` }
    }

    const rawId =
      data?.message?.id ??
      data?.message?._id ??
      data?.data?.id ??
      data?.data?._id ??
      data?.id
    const messageId = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : undefined
    return { ok: true, messageId }
  } catch (error) {
    // Error de red o timeout: el envío queda incierto para evitar reintentos duplicados.
    return { ok: false, error: (error as Error).message, uncertain: true }
  }
}

export async function sendTextViaZernio(input: {
  conversationId: string
  text: string
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  return postZernioInboxMessage({
    conversationId: input.conversationId,
    accountId: input.accountId,
    apiKey: input.apiKey,
    payload: { message: input.text },
  })
}

export async function sendMediaViaZernio(input: {
  conversationId: string
  attachmentUrl: string
  caption?: string
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  return postZernioInboxMessage({
    conversationId: input.conversationId,
    accountId: input.accountId,
    apiKey: input.apiKey,
    payload: {
      attachmentUrl: input.attachmentUrl,
      ...(input.caption ? { message: input.caption } : {}),
    },
  })
}

export async function sendInteractiveViaZernio(input: {
  conversationId: string
  interactive: ZernioInteractivePayload
  fallbackText: string
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  const interactiveObject = buildZernioInteractiveObject(input.interactive)
  const sent = await postZernioInboxMessage({
    conversationId: input.conversationId,
    accountId: input.accountId,
    apiKey: input.apiKey,
    payload: {
      message: input.fallbackText,
      interactive: interactiveObject,
    },
  })

  // Si Meta/Zernio rechaza el formato interactivo (ej. >24h o validación), cae a texto plano.
  if (!sent.ok && !sent.uncertain) {
    console.warn('[Zernio] Falló mensaje interactivo, enviando texto fallback:', sent.error)
    return sendTextViaZernio({
      conversationId: input.conversationId,
      text: input.fallbackText,
      accountId: input.accountId,
      apiKey: input.apiKey,
    })
  }
  return sent
}
