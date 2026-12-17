import type { OfficialCatalog } from './catalog'
import { defaultBranchSettings, WEEK_DAYS, type BranchSettings, type ChatbotSettings } from './settings'

export type AiTurn = { role: 'user' | 'assistant'; content: string }

export type BotAiContext = {
  tenantName: string
  customerName: string | null
  customerBranchName: string | null
  catalog: OfficialCatalog
  settings: ChatbotSettings
  history: AiTurn[]
  message: string
}

export type BotAiResult = { reply: string; handoff: boolean }

function branchInfo(settings: ChatbotSettings, branchId: string) {
  const branch = settings.branches.find((item) => item.branchId === branchId) ?? defaultBranchSettings(branchId)
  return {
    hours: Object.fromEntries(WEEK_DAYS.map((day, index) => [day, branch.hours[index] || 'Cerrado'])),
    exceptions: branch.exceptions,
    promotions: branch.promotions.filter((promo) => promo.active),
  }
}

export function buildSystemPrompt(context: BotAiContext): string {
  const branches = context.catalog.branches.map((branch) => ({
    id: branch.id,
    name: branch.name,
    currency: context.catalog.currency,
    plans: branch.plans.map((plan) => ({
      id: plan.id,
      name: plan.name,
      price: plan.price,
      durationDays: plan.durationDays,
    })),
    ...branchInfo(context.settings, branch.id),
  }))

  return [
    `Eres el asistente comercial de ${context.tenantName} por WhatsApp.`,
    'Responde en español, claro y breve.',
    'Reglas obligatorias:',
    '- Usa únicamente los planes, precios, horarios, excepciones y promociones incluidos en DATOS_OFICIALES.',
    '- Nunca inventes precios, descuentos, promociones, condiciones, medios de pago ni enlaces.',
    '- No calcules precios con cashback. Los precios son los de ALLCRM.',
    '- No tienes acceso a saldos, billeteras, pagos, evaluaciones ni datos de privacidad. Si preguntan por saldo, cuenta, pago o evaluación, responde con handoff=true.',
    '- Si la persona pide hablar con alguien, reclama o pide privacidad/retiro de datos, responde con handoff=true.',
    '- Consulta general de planes: muestra primero las duraciones disponibles y luego las variantes; no mezcles precios de otra sede.',
    '- Pregunta la sede solo si el resultado cambia entre sedes. Si la persona menciona una sede, respétala.',
    '- Distingue entre plan mencionado, plan mostrado y plan elegido. Si hay ambigüedad, pregunta antes de afirmar una elección.',
    '- Referencias como "el segundo" solo se resuelven si el historial muestra claramente las opciones en orden; si no, pregunta.',
    '- Las promociones son informativas y no cambian el precio oficial del plan.',
    '- Si no tienes información suficiente, handoff=true y no inventes.',
    `Socio conocido por su número (solo nombre de trato, puede ser null): ${JSON.stringify(context.customerName)}`,
    `Sede habitual del socio según su último pago (referencia de solo lectura, puede ser null): ${JSON.stringify(context.customerBranchName)}`,
    'Si el socio conocido pide información de su sede y no especifica otra, puedes usar su sede habitual como referencia; si pide otra, respétala.',
    'Devuelve SOLO JSON válido con forma {"reply":"texto","handoff":false}.',
    `DATOS_OFICIALES=${JSON.stringify({ branches })}`,
  ].join('\n')
}

export function parseAiResponse(content: unknown): BotAiResult {
  if (typeof content !== 'string') throw new Error('Respuesta de IA inválida')
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    throw new Error('La IA no devolvió JSON válido')
  }
  const record = parsed as { reply?: unknown; handoff?: unknown }
  const reply = typeof record.reply === 'string' ? record.reply.trim() : ''
  if (!reply || reply.length > 4000) throw new Error('Respuesta de IA vacía o demasiado larga')
  return { reply, handoff: record.handoff === true }
}

type AiProviderConfig = {
  provider: 'groq' | 'openai'
  apiKey: string
  baseUrl: string
  model: string
}

/**
 * Proveedor temporal configurable por entorno.
 * - Groq usa su endpoint compatible con OpenAI mientras llega la clave de OpenAI.
 * - Para cambiar a OpenAI: CHATBOT_AI_PROVIDER=openai + OPENAI_API_KEY (sin tocar código).
 */
export function resolveAiConfig(env: NodeJS.ProcessEnv = process.env): AiProviderConfig | null {
  const requested = (env.CHATBOT_AI_PROVIDER || '').trim().toLowerCase()
  const provider =
    requested === 'openai' || requested === 'groq'
      ? requested
      : env.OPENAI_API_KEY?.trim()
        ? 'openai'
        : env.GROQ_API_KEY?.trim()
          ? 'groq'
          : ''

  if (provider === 'openai') {
    const apiKey = (env.OPENAI_API_KEY || env.CHATBOT_AI_API_KEY || '').trim()
    if (!apiKey) return null
    return {
      provider: 'openai',
      apiKey,
      baseUrl: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/$/, ''),
      model: (env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
    }
  }

  if (provider === 'groq') {
    const apiKey = (env.GROQ_API_KEY || env.CHATBOT_AI_API_KEY || '').trim()
    if (!apiKey) return null
    return {
      provider: 'groq',
      apiKey,
      baseUrl: (env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').trim().replace(/\/$/, ''),
      model: (env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(),
    }
  }

  return null
}

export async function generateBotReply(
  context: BotAiContext,
  fetchImpl: typeof fetch = fetch
): Promise<BotAiResult> {
  const config = resolveAiConfig()
  if (!config) {
    return {
      reply: 'No puedo responderte automáticamente en este momento. Te derivamos con recepción para ayudarte.',
      handoff: true,
    }
  }
  const history = context.history.slice(-8).map((turn) => ({ role: turn.role, content: turn.content }))
  const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: buildSystemPrompt(context) },
        ...history,
        { role: 'user', content: context.message },
      ],
    }),
  })
  if (!response.ok) {
    throw new Error(`${config.provider} respondió ${response.status}`)
  }
  const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> }
  return parseAiResponse(data.choices?.[0]?.message?.content)
}
