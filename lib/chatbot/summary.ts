import { resolveAiConfig, type AiTurn } from './ai'

export type ConversationSummary = {
  tema: string | null
  sede: string | null
  planConsultado: string | null
  opcionesMostradas: string[]
  eleccionExplicita: string | null
  preguntaPendiente: string | null
}

const LIMITS = {
  tema: 120,
  sede: 80,
  planConsultado: 120,
  opcion: 120,
  eleccionExplicita: 120,
  preguntaPendiente: 180,
}

const UNSAFE_SUMMARY_PATTERN = /(?:https?:\/\/|www\.|@|\b(?:\+?\d[-\s]?){7,}\b|\$\s*\d|\bUSD\b)/i

function sanitizeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const clean = value.replace(/\s+/g, ' ').trim()
  if (!clean || clean.length > maxLength) return null
  if (UNSAFE_SUMMARY_PATTERN.test(clean)) return null
  return clean
}

function sanitizeOptions(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    const clean = sanitizeText(item, LIMITS.opcion)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    result.push(clean)
    if (result.length >= 10) break
  }
  return result
}

export function parseConversationSummary(raw: unknown): ConversationSummary | null {
  if (!raw) return null
  let input: unknown = raw
  if (typeof raw === 'string') {
    try {
      input = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const record = input as Record<string, unknown>
  const summary: ConversationSummary = {
    tema: sanitizeText(record.tema, LIMITS.tema),
    sede: sanitizeText(record.sede, LIMITS.sede),
    planConsultado: sanitizeText(record.planConsultado, LIMITS.planConsultado),
    opcionesMostradas: sanitizeOptions(record.opcionesMostradas),
    eleccionExplicita: sanitizeText(record.eleccionExplicita, LIMITS.eleccionExplicita),
    preguntaPendiente: sanitizeText(record.preguntaPendiente, LIMITS.preguntaPendiente),
  }
  const hasContent =
    Boolean(summary.tema) ||
    Boolean(summary.sede) ||
    Boolean(summary.planConsultado) ||
    summary.opcionesMostradas.length > 0 ||
    Boolean(summary.eleccionExplicita) ||
    Boolean(summary.preguntaPendiente)
  return hasContent ? summary : null
}

function parseModelJson(content: string): unknown {
  const trimmed = content.trim()
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  return JSON.parse(withoutFence)
}

const SUMMARY_SYSTEM_PROMPT = [
  'Eres un resumidor de conversaciones comerciales de un gimnasio por WhatsApp.',
  'Devuelve ÚNICAMENTE un JSON válido con estas claves exactas:',
  '{"tema": string|null, "sede": string|null, "planConsultado": string|null, "opcionesMostradas": string[], "eleccionExplicita": string|null, "preguntaPendiente": string|null}',
  'Reglas:',
  '- Resume solo la parte comercial separable de la conversación.',
  '- opcionesMostradas debe listar en orden las opciones que se mostraron (máximo 10).',
  '- Si cambió la sede, descarta la oferta anterior; no mezcles sedes.',
  '- "el segundo" u otras referencias se resuelven por el orden mostrado.',
  '- Un saludo simple no arrastra la consulta anterior.',
  '- NO incluyas nombres de personas, teléfonos, cédulas, correos, direcciones, documentos, precios, montos, enlaces ni mensajes completos.',
  '- Si un dato no aplica o no se conoce, usa null (o [] para opcionesMostradas).',
].join('\n')

export async function generateConversationSummary(
  input: {
    previousSummary?: ConversationSummary | null
    history: AiTurn[]
    userMessage: string
    assistantReply: string
  },
  options: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = {}
): Promise<ConversationSummary | null> {
  const env = options.env ?? process.env
  const config = resolveAiConfig(env as NodeJS.ProcessEnv)
  if (!config) return null
  const fetchImpl = options.fetchImpl ?? fetch

  const userPayload = {
    resumenPrevio: input.previousSummary ?? null,
    historialReciente: input.history
      .filter((turn) => turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string')
      .slice(-8),
    mensajeUsuario: input.userMessage,
    respuestaAsistente: input.assistantReply,
  }

  try {
    const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        max_tokens: 400,
        messages: [
          { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(userPayload) },
        ],
      }),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      console.error(`${config.provider} resumen respondió ${response.status}:`, detail.slice(0, 300))
      return null
    }
    const data = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: unknown } }>
    } | null
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || !content.trim()) return null
    return parseConversationSummary(parseModelJson(content))
  } catch (error) {
    console.error('No se pudo generar el resumen estructurado (LLM2):', (error as Error).message)
    return null
  }
}

export type HandoffSummaryInput = {
  tenantName: string
  messages: string[]
  lastMessage?: string | null
  lastAssistantReply?: string | null
  previousSummary?: ConversationSummary | null
}

const HANDOFF_SUMMARY_SYSTEM_PROMPT = [
  'Redacta un resumen breve y claro para el equipo de recepción de un gimnasio sobre una conversación de WhatsApp.',
  'Responde en español, en 2 a 4 líneas (máximo 700 caracteres), en texto plano sin Markdown ni asteriscos.',
  'Indica qué consultó el cliente, la sede o plan de interés y qué necesita o queda pendiente para que recepción lo atienda.',
  'Usa solo la información del historial y de la última respuesta del bot. No inventes precios, promociones ni condiciones.',
  'No incluyas nombres de personas, teléfonos, cédulas, correos ni enlaces.',
].join('\n')

function cleanHandoffSummary(value: string): string {
  return value
    .replace(/^```(?:texto|text)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/[*_#`]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, 700)
}

/** Resumen legible de respaldo si la IA no está disponible o falla. */
export function buildHandoffSummaryFallback(input: HandoffSummaryInput): string {
  const summary = input.previousSummary
  const parts: string[] = []
  if (summary?.tema) parts.push(`Tema: ${summary.tema}`)
  if (summary?.sede) parts.push(`Sede: ${summary.sede}`)
  if (summary?.planConsultado) parts.push(`Plan consultado: ${summary.planConsultado}`)
  if (summary?.opcionesMostradas?.length) parts.push(`Opciones mostradas: ${summary.opcionesMostradas.join(', ')}`)
  if (summary?.eleccionExplicita) parts.push(`Opción de interés: ${summary.eleccionExplicita}`)
  if (summary?.preguntaPendiente) parts.push(`Pendiente: ${summary.preguntaPendiente}`)
  const lastMessage = (input.lastMessage || input.messages[input.messages.length - 1] || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (lastMessage) parts.push(`Último mensaje del cliente: ${lastMessage.slice(0, 300)}`)
  return parts.length > 0 ? parts.join(' · ').slice(0, 700) : 'El cliente solicita atención de recepción.'
}

export async function generateHandoffSummary(
  input: HandoffSummaryInput,
  options: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = {}
): Promise<string> {
  const fallback = buildHandoffSummaryFallback(input)
  const env = options.env ?? process.env
  const config = resolveAiConfig(env as NodeJS.ProcessEnv)
  if (!config) return fallback
  const fetchImpl = options.fetchImpl ?? fetch
  const messages = input.messages
    .map((text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''))
    .filter((text) => text && text !== '[audio]')
    .slice(-8)
  const userPayload = {
    gimnasio: input.tenantName,
    mensajesRecientes: messages,
    mensajeActual: input.lastMessage?.replace(/\s+/g, ' ').trim() || null,
    ultimaRespuestaBot: input.lastAssistantReply?.replace(/\s+/g, ' ').trim() || null,
    resumenPrevio: input.previousSummary ?? null,
  }

  try {
    const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.2,
        max_tokens: 300,
        messages: [
          { role: 'system', content: HANDOFF_SUMMARY_SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(userPayload) },
        ],
      }),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      console.error(`${config.provider} resumen de recepción respondió ${response.status}:`, detail.slice(0, 300))
      return fallback
    }
    const data = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: unknown } }>
    } | null
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string') return fallback
    const summary = cleanHandoffSummary(content)
    return summary || fallback
  } catch (error) {
    console.error('No se pudo generar el resumen de recepción:', (error as Error).message)
    return fallback
  }
}
