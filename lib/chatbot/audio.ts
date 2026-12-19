import { prisma } from '@/lib/prisma'

export type AudioMarkerData = {
  messageId: string
  mimeType: string | null
}

const AUDIO_MARKER_PREFIX = '__chatbot_audio__:'
const MAX_AUDIO_BASE64_CHARS = 18 * 1024 * 1024
const MAX_TRANSCRIPT_CHARS = 4000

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

export async function transcribeWhatsAppAudio(
  input: { tenantId: string; instanceName: string; messageId: string; mimeType: string | null },
  fetchImpl: typeof fetch = fetch
): Promise<GeminiTranscriptionResult> {
  const media = await fetchEvolutionMediaBase64(input, fetchImpl)
  if (!media.ok) return media
  return transcribeAudioWithGemini(
    { base64: media.base64, mimeType: media.mimeType || input.mimeType },
    fetchImpl
  )
}
