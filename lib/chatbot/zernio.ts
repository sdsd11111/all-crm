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

function truncateMultilineText(value: string, maxLength: number): string {
  const clean = value.trim()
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

/**
 * Convierte una ubicación compartida de WhatsApp/Zernio (metadata.location con latitud/longitud)
 * en texto con enlace de Google Maps, que la IA y la herramienta de distancias ya entienden.
 */
export function buildSharedLocationText(location: unknown): string | null {
  if (!location || typeof location !== 'object' || Array.isArray(location)) return null
  const record = location as Record<string, unknown>
  const latitude = Number(record.latitude ?? record.lat)
  const longitude = Number(record.longitude ?? record.lng ?? record.lon)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null
  return `Mi ubicación compartida: https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`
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

type ZernioUnknownRecord = Record<string, unknown>

function zAsRecord(value: unknown): ZernioUnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as ZernioUnknownRecord)
    : null
}

function zFirstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

/**
 * Extrae la respuesta de un formulario nativo (WhatsApp Flow / nfm_reply).
 * Zernio la manda en metadata.flowResponseData o metadata.flowResponseJson según el evento.
 */
export function extractZernioFlowResponse(
  msg: ZernioUnknownRecord,
  metadata: ZernioUnknownRecord | null
): ZernioUnknownRecord | null {
  const interactive = zAsRecord(msg.interactive)
  const nfmReply =
    zAsRecord(interactive?.nfm_reply) ??
    zAsRecord(msg.nfm_reply) ??
    zAsRecord(msg.nfmReply)
  const candidates: unknown[] = [
    metadata?.flowResponseData,
    metadata?.flowResponseJson,
    metadata?.flow_response_data,
    metadata?.flow_response_json,
    msg.flowResponseData,
    msg.flowResponseJson,
    msg.flow_response_data,
    msg.flow_response_json,
    nfmReply?.response_json,
    nfmReply?.responseJson,
    nfmReply?.response,
    nfmReply?.data,
  ]
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue
    let parsed: unknown = candidate
    if (typeof candidate === 'string') {
      try {
        parsed = JSON.parse(candidate)
      } catch {
        continue
      }
    }
    const record = zAsRecord(parsed)
    if (!record) continue
    const nestedData = zAsRecord(record.data)
    if (nestedData) {
      const { data: _nested, ...rest } = record
      return { ...rest, ...nestedData }
    }
    return record
  }
  return null
}

/**
 * Extrae el texto de un mensaje entrante de Zernio (texto normal, respuestas de lista o de botón).
 * Zernio devuelve en `metadata.interactiveId` el id real en listas, pero en botones quick-reply
 * puede devolver el índice ("0", "1", ...); en ese caso se usa el texto visible del botón.
 */
export function extractZernioIncomingText(
  msg: ZernioUnknownRecord,
  metadata: ZernioUnknownRecord | null
): string {
  const interactive = zAsRecord(msg.interactive)
  const buttonReply = zAsRecord(interactive?.button_reply) ?? zAsRecord(msg.buttonReply)
  const listReply = zAsRecord(interactive?.list_reply) ?? zAsRecord(msg.listReply)
  const buttonObj = zAsRecord(msg.button)
  const replyObj = zAsRecord(msg.reply)
  const interactiveType =
    zFirstString(metadata?.interactiveType, msg.interactiveType, interactive?.type)?.toLowerCase() ?? ''
  const interactiveId = zFirstString(
    metadata?.interactiveId,
    metadata?.buttonPayload,
    msg.interactiveId,
    msg.buttonPayload,
    buttonReply?.id,
    listReply?.id,
    buttonObj?.payload,
    replyObj?.id,
    msg.selectedId,
    msg.buttonId,
    msg.listId
  )
  const visibleText = zFirstString(
    buttonReply?.title,
    listReply?.title,
    buttonObj?.text,
    replyObj?.title,
    msg.text,
    msg.body,
    msg.content,
    typeof msg.message === 'string' ? msg.message : null
  )
  const isButtonReply =
    interactiveType === 'button_reply' || Boolean(buttonReply) || Boolean(buttonObj)
  const raw =
    isButtonReply && interactiveId && /^\d+$/.test(interactiveId)
      ? visibleText ?? interactiveId
      : interactiveId ?? visibleText ?? msg.text ?? msg.body ?? msg.content ?? ''
  return normalizeZernioInteractiveInput(String(raw ?? ''))
}

export function buildZernioInteractiveObject(payload: ZernioInteractivePayload): Record<string, unknown> {
  const base: Record<string, unknown> = {
    type: payload.type,
    body: { text: truncateMultilineText(payload.bodyText, 1024) },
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

function formatZernioButtonMessageText(input: {
  headerText?: string
  bodyText: string
  footerText?: string
}): string {
  const parts: string[] = []
  if (input.headerText?.trim()) parts.push(`*${input.headerText.trim()}*`)
  if (input.bodyText.trim()) parts.push(input.bodyText.trim())
  if (input.footerText?.trim()) parts.push(`_${input.footerText.trim()}_`)
  return truncateMultilineText(parts.join('\n\n'), 1024)
}

export async function sendInteractiveViaZernio(input: {
  conversationId: string
  interactive: ZernioInteractivePayload
  fallbackText: string
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  // Zernio exige `buttons` a nivel raíz para quick-reply buttons (no `interactive.type = "button"`).
  const payload: Record<string, unknown> =
    input.interactive.type === 'button'
      ? {
          message: formatZernioButtonMessageText({
            headerText: input.interactive.headerText,
            bodyText: input.interactive.bodyText,
            footerText: input.interactive.footerText,
          }),
          buttons: input.interactive.buttons.slice(0, 3).map((btn) => ({
            id: truncateText(btn.id, 256),
            title: truncateText(btn.title, 20),
          })),
        }
      : {
          message: input.fallbackText,
          interactive: buildZernioInteractiveObject(input.interactive),
        }

  const sent = await postZernioInboxMessage({
    conversationId: input.conversationId,
    accountId: input.accountId,
    apiKey: input.apiKey,
    payload,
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

/**
 * Envía una tarjeta nativa de WhatsApp con imagen en el header + botones de respuesta rápida.
 */
export async function sendMediaButtonsViaZernio(input: {
  conversationId: string
  imageUrl: string
  bodyText: string
  footerText?: string
  buttons: ZernioButtonItem[]
  fallbackText: string
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  const sent = await postZernioInboxMessage({
    conversationId: input.conversationId,
    accountId: input.accountId,
    apiKey: input.apiKey,
    payload: {
      attachmentUrl: input.imageUrl.trim(),
      message: formatZernioButtonMessageText({
        bodyText: input.bodyText,
        footerText: input.footerText,
      }),
      buttons: input.buttons.slice(0, 3).map((btn) => ({
        id: truncateText(btn.id, 256),
        title: truncateText(btn.title, 20),
      })),
    },
  })

  if (!sent.ok && !sent.uncertain) {
    return sendMediaViaZernio({
      conversationId: input.conversationId,
      attachmentUrl: input.imageUrl,
      caption: input.fallbackText,
      accountId: input.accountId,
      apiKey: input.apiKey,
    })
  }
  return sent
}

const zernioConversationCache = new Map<string, { conversationId: string; expiresAt: number }>()
const ZERNIO_CACHE_TTL_MS = 10 * 60 * 1000

export function clearZernioConversationCache(): void {
  zernioConversationCache.clear()
}

export async function findZernioConversationIdByPhone(
  phone: string,
  options?: { accountId?: string; apiKey?: string }
): Promise<string | null> {
  const digits = normalizePhoneDigits(phone)
  if (!digits) return null

  const cached = zernioConversationCache.get(digits)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.conversationId
  }

  const apiKey = (options?.apiKey || process.env.ZERNIO_API_KEY || '').trim()
  const accountId = (options?.accountId || process.env.ZERNIO_ACCOUNT_ID || '').trim()
  const baseUrl = (process.env.ZERNIO_API_URL || DEFAULT_ZERNIO_API_URL).trim().replace(/\/$/, '')
  if (!apiKey || !accountId) return null

  let cursor: string | null = null
  for (let page = 0; page < 4; page += 1) {
    const params = new URLSearchParams({ accountId, limit: '50' })
    if (cursor) params.set('cursor', cursor)

    try {
      const response = await fetch(`${baseUrl}/inbox/conversations?${params.toString()}`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${apiKey}` },
      })
      if (!response.ok) return null

      const json = (await response.json().catch(() => null)) as {
        data?: Array<{
          id?: unknown
          _id?: unknown
          participantId?: unknown
          participantUsername?: unknown
        }>
        pagination?: { hasMore?: unknown; nextCursor?: unknown }
      } | null

      const list = Array.isArray(json?.data) ? json.data : []
      for (const conv of list) {
        const pId = typeof conv.participantId === 'string' ? normalizePhoneDigits(conv.participantId) : ''
        const pUser =
          typeof conv.participantUsername === 'string' ? normalizePhoneDigits(conv.participantUsername) : ''
        if (pId === digits || pUser === digits) {
          const convId =
            typeof conv.id === 'string' && conv.id.trim()
              ? conv.id.trim()
              : typeof conv._id === 'string' && conv._id.trim()
                ? conv._id.trim()
                : null
          if (convId) {
            zernioConversationCache.set(digits, {
              conversationId: convId,
              expiresAt: Date.now() + ZERNIO_CACHE_TTL_MS,
            })
            return convId
          }
        }
      }

      if (json?.pagination?.hasMore === true && typeof json.pagination.nextCursor === 'string') {
        cursor = json.pagination.nextCursor
      } else {
        break
      }
    } catch {
      return null
    }
  }

  return null
}

export async function sendTextToPhoneViaZernio(input: {
  phone: string
  text: string
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  if (!isZernioPhoneAllowed(input.phone)) {
    return { ok: false, error: 'Número no permitido en modo pruebas Zernio' }
  }
  const conversationId = await findZernioConversationIdByPhone(input.phone, {
    accountId: input.accountId,
    apiKey: input.apiKey,
  })
  if (!conversationId) {
    return { ok: false, error: 'No se encontró conversación activa en Zernio para este número' }
  }
  return sendTextViaZernio({
    conversationId,
    text: input.text,
    accountId: input.accountId,
    apiKey: input.apiKey,
  })
}

export async function sendMediaToPhoneViaZernio(input: {
  phone: string
  attachmentUrl: string
  caption?: string
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  if (!isZernioPhoneAllowed(input.phone)) {
    return { ok: false, error: 'Número no permitido en modo pruebas Zernio' }
  }
  const conversationId = await findZernioConversationIdByPhone(input.phone, {
    accountId: input.accountId,
    apiKey: input.apiKey,
  })
  if (!conversationId) {
    return { ok: false, error: 'No se encontró conversación activa en Zernio para este número' }
  }
  return sendMediaViaZernio({
    conversationId,
    attachmentUrl: input.attachmentUrl,
    caption: input.caption,
    accountId: input.accountId,
    apiKey: input.apiKey,
  })
}

export async function sendInteractiveToPhoneViaZernio(input: {
  phone: string
  interactive: ZernioInteractivePayload
  fallbackText: string
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  if (!isZernioPhoneAllowed(input.phone)) {
    return { ok: false, error: 'Número no permitido en modo pruebas Zernio' }
  }
  const conversationId = await findZernioConversationIdByPhone(input.phone, {
    accountId: input.accountId,
    apiKey: input.apiKey,
  })
  if (!conversationId) {
    return { ok: false, error: 'No se encontró conversación activa en Zernio para este número' }
  }
  return sendInteractiveViaZernio({
    conversationId,
    interactive: input.interactive,
    fallbackText: input.fallbackText,
    accountId: input.accountId,
    apiKey: input.apiKey,
  })
}

export type ZernioCarouselCard = {
  imageUrl: string
  bodyText: string
  buttonId: string
  buttonTitle: string
}

export function buildZernioCarouselObject(input: {
  bodyText: string
  cards: ZernioCarouselCard[]
}): Record<string, unknown> {
  return {
    type: 'carousel',
    body: { text: truncateMultilineText(input.bodyText, 1024) },
    action: {
      cards: input.cards.slice(0, 10).map((card, index) => ({
        card_index: index,
        type: 'button',
        header: {
          type: 'image',
          image: { link: card.imageUrl.trim() },
        },
        body: { text: truncateMultilineText(card.bodyText, 160) },
        action: {
          buttons: [
            {
              type: 'quick_reply',
              quick_reply: {
                id: truncateText(card.buttonId, 256),
                title: truncateText(card.buttonTitle, 20),
              },
            },
          ],
        },
      })),
    },
  }
}

/**
 * Envía un carrusel horizontal deslizable nativo de WhatsApp (2 a 10 tarjetas con foto y botón).
 * Si Meta/Zernio rechaza el carrusel, hace fallback automático al payload interactivo alternativo.
 */
export async function sendCarouselViaZernio(input: {
  conversationId: string
  bodyText: string
  cards: ZernioCarouselCard[]
  fallbackInteractive?: ZernioInteractivePayload
  fallbackText: string
  accountId?: string
  apiKey?: string
}): Promise<ZernioSendResult> {
  if (input.cards.length < 2 || input.cards.length > 10) {
    if (input.fallbackInteractive) {
      return sendInteractiveViaZernio({
        conversationId: input.conversationId,
        interactive: input.fallbackInteractive,
        fallbackText: input.fallbackText,
        accountId: input.accountId,
        apiKey: input.apiKey,
      })
    }
    return sendTextViaZernio({
      conversationId: input.conversationId,
      text: input.fallbackText,
      accountId: input.accountId,
      apiKey: input.apiKey,
    })
  }

  const interactiveObject = buildZernioCarouselObject({
    bodyText: input.bodyText,
    cards: input.cards,
  })
  const sent = await postZernioInboxMessage({
    conversationId: input.conversationId,
    accountId: input.accountId,
    apiKey: input.apiKey,
    payload: {
      message: input.fallbackText,
      interactive: interactiveObject,
    },
  })

  if (!sent.ok && !sent.uncertain) {
    console.warn('[Zernio] Falló carrusel, usando fallback:', sent.error)
    if (input.fallbackInteractive) {
      return sendInteractiveViaZernio({
        conversationId: input.conversationId,
        interactive: input.fallbackInteractive,
        fallbackText: input.fallbackText,
        accountId: input.accountId,
        apiKey: input.apiKey,
      })
    }
    return sendTextViaZernio({
      conversationId: input.conversationId,
      text: input.fallbackText,
      accountId: input.accountId,
      apiKey: input.apiKey,
    })
  }
  return sent
}
