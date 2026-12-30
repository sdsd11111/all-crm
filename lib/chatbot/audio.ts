import { prisma } from '@/lib/prisma'
import { parseZernioRemoteJid } from './zernio'

export type AudioMarkerData = {
  messageId: string
  mimeType: string | null
  /** URL del adjunto de audio (Zernio). Si falta, se intenta buscar por messageId o usar Evolution. */
  mediaUrl?: string | null
}

const AUDIO_MARKER_PREFIX = '__chatbot_audio__:'
const MAX_AUDIO_BASE64_CHARS = 18 * 1024 * 1024
const MAX_TRANSCRIPT_CHARS = 4000
const DEFAULT_ZERNIO_API_URL = 'https://zernio.com/api/v1'

export function encodeAudioMarker(input: AudioMarkerData): string {
  return AUDIO_MARKER_PREFIX + Buffer.from(JSON.stringify(input), 'utf8').toString('base64url')
}

export function isAudioMarker(value: string): boolean {
  return value.startsWith(AUDIO_MARKER_PREFIX)
}

export function decodeAudioMarker(value: string): AudioMarkerData | null {
  if (!isAudioMarker(value)) return null
  try {
    const parsed = JSON.parse(Buffer.from(value.slice(AUDIO_MARKER_PREFIX.length), 'base64url').toString('utf8'))
    if (!parsed || typeof parsed.messageId !== 'string' || !parsed.messageId.trim()) return null
    return {
      messageId: parsed.messageId.trim(),
      mimeType: typeof parsed.mimeType === 'string' && parsed.mimeType.trim() ? parsed.mimeType.trim() : null,
      ...(typeof parsed.mediaUrl === 'string' && parsed.mediaUrl.trim() ? { mediaUrl: parsed.mediaUrl.trim() } : {}),
    }
  } catch {
    return null
  }
}

function normalizeMimeType(value: string | null | undefined): string {
  if (!value) return 'audio/ogg'
  const base = value.split(';')[0].trim().toLowerCase()
  return base || 'audio/ogg'
}

export type EvolutionMediaResult =
  | { ok: true; base64: string; mimeType: string | null }
  | { ok: false; error: string }

export async function fetchEvolutionMediaBase64(
  input: { tenantId: string; instanceName: string; messageId: string },
  fetchImpl: typeof fetch = fetch
): Promise<EvolutionMediaResult> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: input.tenantId },
    select: { evolutionApiUrl: true, evolutionApiKey: true },
  })
  const baseUrl = (tenant?.evolutionApiUrl || process.env.EVOLUTION_API_URL || '').trim().replace(/\/$/, '')
  const apiKey = (tenant?.evolutionApiKey || process.env.EVOLUTION_API_KEY || '').trim()
  if (!baseUrl || !apiKey) {
    return { ok: false, error: 'Integración de Evolution no configurada para descargar audio' }
  }
  try {
    const response = await fetchImpl(
      `${baseUrl}/chat/getBase64FromMediaMessage/${encodeURIComponent(input.instanceName)}`,
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
        headers: { apikey: apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: { key: { id: input.messageId } },
          convertToMp4: false,
        }),
      }
    )
    if (!response.ok) {
      return { ok: false, error: `Evolution media respondió ${response.status}` }
    }
    const data = (await response.json().catch(() => null)) as {
      base64?: unknown
      mimetype?: unknown
      mimeType?: unknown
    } | null
    const base64 = typeof data?.base64 === 'string' ? data.base64 : null
    if (!base64) return { ok: false, error: 'Evolution no devolvió el audio en base64' }
    const mime =
      typeof data?.mimetype === 'string'
        ? data.mimetype
        : typeof data?.mimeType === 'string'
          ? data.mimeType
          : null
    return { ok: true, base64, mimeType: mime }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

export type GeminiTranscriptionResult =
  | { ok: true; text: string }
  | { ok: false; error: string }

export async function transcribeAudioWithGemini(
  input: { base64: string; mimeType: string | null },
  fetchImpl: typeof fetch = fetch,
  env: Record<string, string | undefined> = process.env
): Promise<GeminiTranscriptionResult> {
  const apiKey = (env.GEMINI_API_KEY || '').trim()
  if (!apiKey) return { ok: false, error: 'GEMINI_API_KEY no configurada' }
  if (!input.base64 || input.base64.length > MAX_AUDIO_BASE64_CHARS) {
    return { ok: false, error: 'Audio vacío o demasiado grande para transcribir' }
  }
  const model = (env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-flash-lite').trim()
  const mimeType = normalizeMimeType(input.mimeType)
  try {
    const response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { inline_data: { mime_type: mimeType, data: input.base64 } },
                {
                  text: 'Transcribe literalmente este audio en español. Devuelve solo el texto transcrito, sin comentarios ni resúmenes. Si no hay voz inteligible responde exactamente SIN_AUDIO.',
                },
              ],
            },
          ],
          generationConfig: { temperature: 0, maxOutputTokens: 2048 },
        }),
      }
    )
    if (!response.ok) {
      return { ok: false, error: `Gemini respondió ${response.status}` }
    }
    const data = (await response.json().catch(() => null)) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>
    } | null
    const parts = data?.candidates?.[0]?.content?.parts ?? []
    const text = parts
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n')
      .trim()
    if (!text || /^SIN_AUDIO$/i.test(text)) {
      return { ok: false, error: 'No se detectó voz inteligible en el audio' }
    }
    return { ok: true, text: text.slice(0, MAX_TRANSCRIPT_CHARS) }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

function resolveZernioUrl(rawUrl: string, env: Record<string, string | undefined>): string {
  const base = (env.ZERNIO_API_URL || DEFAULT_ZERNIO_API_URL).trim().replace(/\/$/, '')
  return new URL(rawUrl, `${new URL(base).origin}/`).toString()
}

async function fetchZernioMediaBase64(
  input: { url: string; apiKey?: string },
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>
): Promise<EvolutionMediaResult> {
  const apiKey = (input.apiKey || env.ZERNIO_API_KEY || '').trim()
  try {
    const response = await fetchImpl(resolveZernioUrl(input.url, env), {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    })
    if (!response.ok) {
      return { ok: false, error: `Zernio media respondió ${response.status}` }
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (!buffer.length) return { ok: false, error: 'Zernio devolvió el audio vacío' }
    const base64 = buffer.toString('base64')
    if (base64.length > MAX_AUDIO_BASE64_CHARS) {
      return { ok: false, error: 'Audio demasiado grande para transcribir' }
    }
    return {
      ok: true,
      base64,
      mimeType: response.headers.get('content-type'),
    }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

async function findZernioAudioUrlByMessageId(
  input: { conversationId: string; messageId: string; accountId?: string; apiKey?: string },
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>
): Promise<string | null> {
  const apiKey = (input.apiKey || env.ZERNIO_API_KEY || '').trim()
  const accountId = (input.accountId || env.ZERNIO_ACCOUNT_ID || '').trim()
  if (!apiKey || !accountId) return null
  const base = (env.ZERNIO_API_URL || DEFAULT_ZERNIO_API_URL).trim().replace(/\/$/, '')
  const params = new URLSearchParams({ accountId, limit: '50', sortOrder: 'desc' })
  try {
    const response = await fetchImpl(
      `${base}/inbox/conversations/${encodeURIComponent(input.conversationId)}/messages?${params.toString()}`,
      {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${apiKey}` },
      }
    )
    if (!response.ok) return null
    const data = (await response.json().catch(() => null)) as {
      messages?: Array<Record<string, unknown>>
      data?: Array<Record<string, unknown>>
    } | null
    const messages = Array.isArray(data?.messages) ? data.messages : Array.isArray(data?.data) ? data.data : []
    for (const msg of messages) {
      const id = typeof msg.id === 'string' ? msg.id : typeof msg._id === 'string' ? msg._id : ''
      if (id !== input.messageId) continue
      const attachments = Array.isArray(msg.attachments) ? msg.attachments : []
      for (const item of attachments) {
        if (!item || typeof item !== 'object') continue
        const attachment = item as Record<string, unknown>
        const type = typeof attachment.type === 'string' ? attachment.type.toLowerCase() : ''
        const mime = typeof attachment.mimeType === 'string' ? attachment.mimeType.toLowerCase() : ''
        if (type.includes('audio') || mime.includes('audio')) {
          const url = attachment.url ?? attachment.mediaUrl ?? attachment.attachmentUrl
          if (typeof url === 'string' && url.trim()) return url.trim()
        }
      }
      const direct = msg.attachmentUrl ?? msg.mediaUrl
      if (typeof direct === 'string' && direct.trim()) return direct.trim()
    }
  } catch {
    return null
  }
  return null
}

export async function transcribeWhatsAppAudio(
  input: {
    tenantId: string
    instanceName: string
    messageId: string
    mimeType: string | null
    mediaUrl?: string | null
    remoteJid?: string | null
  },
  fetchImpl: typeof fetch = fetch,
  env: Record<string, string | undefined> = process.env
): Promise<GeminiTranscriptionResult> {
  // Zernio (WhatsApp oficial): el audio se descarga con la URL del adjunto o consultando el mensaje.
  const zernioTarget = input.remoteJid ? parseZernioRemoteJid(input.remoteJid) : null
  let mediaUrl = input.mediaUrl?.trim() || null
  if (!mediaUrl && zernioTarget) {
    mediaUrl = await findZernioAudioUrlByMessageId(
      {
        conversationId: zernioTarget.conversationId,
        messageId: input.messageId,
        apiKey: env.ZERNIO_API_KEY,
        accountId: env.ZERNIO_ACCOUNT_ID,
      },
      fetchImpl,
      env
    )
  }
  if (mediaUrl) {
    const media = await fetchZernioMediaBase64({ url: mediaUrl, apiKey: env.ZERNIO_API_KEY }, fetchImpl, env)
    if (!media.ok) return media
    return transcribeAudioWithGemini(
      { base64: media.base64, mimeType: media.mimeType || input.mimeType },
      fetchImpl,
      env
    )
  }
  const media = await fetchEvolutionMediaBase64(input, fetchImpl)
  if (!media.ok) return media
  return transcribeAudioWithGemini(
    { base64: media.base64, mimeType: media.mimeType || input.mimeType },
    fetchImpl,
    env
  )
}
