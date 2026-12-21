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
