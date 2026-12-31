import type { OfficialCatalog } from './catalog'
import type { ChatbotSettings } from './settings'
import type { ConversationSummary } from './summary'
import {
  ADMIN_TOOL_DEFINITIONS,
  BOT_TOOL_DEFINITIONS,
  executeBotToolAsync,
  type BotToolContext,
  type ToolExecutionResult,
} from './tools'
import type { EnrollmentStartInfo } from './enrollment'

export type AiTurn = { role: 'user' | 'assistant'; content: string }

export type BotAiContext = {
  tenantName: string
  /** Se usan en el servidor para validar guardrails; no se envían al modelo. */
  catalog: OfficialCatalog
  settings: ChatbotSettings
  history: AiTurn[]
  /** Resumen estructurado (LLM2) sin datos personales; complementa el historial reciente. */
  summary?: ConversationSummary | null
  /** Correcciones guardadas por el número autorizado del gimnasio. */
  corrections?: string[]
  /** El cliente está en un paso del flujo de pre-inscripción y necesita una respuesta a su duda. */
  enrollmentHelp?: { step: string; prompt: string; collected?: string }
  message: string
  /** Nota de corrección para un reintento tras un bloqueo de guardrail. */
  correctionNote?: string | null
  /** Datos server-side para ejecutar herramientas; nunca se serializan al modelo. */
  toolContext: BotToolContext
}

export type BotAiDiagnostic = {
  kind: 'AI_ERROR'
  reason: string
  summary: string
  details?: Record<string, unknown>
}

export type BotAiResult = {
  reply: string
  handoff: boolean
  controlMode?: 'BOT' | 'HUMAN' | 'PRIVACY_HOLD' | 'PRIVACY_PENDING' | 'PRIVACY_CONFIRM'
  reset?: boolean
  serverAuthored?: boolean
  /** Se mostraron promociones vigentes al usuario en este turno. */
  promotionsShown?: boolean
  /** Motivo de la derivación para el registro de incidencias. */
  handoffReason?: string
  /** Resumen fijo para el aviso a recepción (p. ej. pre-inscripción); evita pasar datos sensibles a la IA. */
  handoffSummary?: string
  /** La IA inició el flujo guiado de pre-inscripción; el worker crea el borrador. */
  enrollmentStart?: EnrollmentStartInfo
  handoffSource?: 'ai_tool' | 'provider_error' | 'no_ai_config' | 'tool_rounds' | 'invalid_response'
  /** Fallo técnico de la IA que provocó la derivación. */
  diagnostic?: BotAiDiagnostic
}

/**
 * El prompt ya no incrusta catálogo, horarios ni datos del socio.
 * La IA debe consultar mediante herramientas y el servidor conserva la autoridad.
 */
function todayInGuayaquil(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function buildSystemPrompt(context: BotAiContext): string {
  return [
    `Eres el asistente comercial de ${context.tenantName} por WhatsApp.`,
    ...(context.toolContext.isAdminPhone
      ? [
          `Modo administrador: este chat pertenece al número autorizado del gimnasio. Puedes modificar horarios, cierres/excepciones y promociones con las herramientas admin_* cuando el mensaje lo pida explícitamente en lenguaje natural (también valen audios transcritos). Para consultas normales de clientes responde como de costumbre.`,
          `Fecha actual en Loja, Ecuador (America/Guayaquil): ${todayInGuayaquil(context.toolContext.now)}. Úsala para convertir expresiones como "hoy", "mañana", "el lunes" o "esta semana" a fechas exactas YYYY-MM-DD antes de llamar a una herramienta admin_*. Para rangos de fechas envía todas las fechas afectadas.`,
          'Reglas de administración: si falta sede, fecha/día u horario, pregunta antes de llamar a la herramienta. Para cierres de una fecha específica usa admin_registrar_excepcion_horario; para cambiar el horario fijo semanal usa admin_actualizar_horario_semanal; para promociones usa admin_gestionar_promocion. Después de aplicar un cambio, confirma con un resumen claro de lo guardado. Si la herramienta devuelve error, explica el motivo y pide aclaración; no inventes que se guardó.',
        ]
      : []),
    ...(context.summary
      ? [
          `Contexto comercial previo (resumen estructurado sin datos personales): ${JSON.stringify(context.summary)}. Úsalo para recordar sede, plan consultado, opciones mostradas y pregunta pendiente; si el usuario cambia de sede o de tema, descártalo.`,
        ]
      : []),
    ...(context.corrections && context.corrections.length > 0
      ? [
          'Correcciones aprobadas por el administrador del gimnasio (aplícalas como regla del negocio cuando la consulta lo amerite; tienen prioridad sobre respuestas generales, pero nunca cambies precios oficiales de planes, horarios ni excepciones oficiales, promociones ni datos que devuelven las herramientas):',
          ...context.corrections.map((text, index) => `${index + 1}. ${text}`),
        ]
      : []),
    ...(context.enrollmentHelp
      ? [
          'El cliente está en medio de una pre-inscripción guiada por WhatsApp.',
          `Paso pendiente (${context.enrollmentHelp.step}): ${context.enrollmentHelp.prompt}`,
          ...(context.enrollmentHelp.collected
            ? [`Datos ya capturados en el borrador: ${context.enrollmentHelp.collected}. No vuelvas a pedir esos datos.`]
            : []),
          'Responde breve y claramente la duda o comentario del cliente (puedes usar herramientas comerciales oficiales si hace falta) y al final recuérdale amablemente que complete ese paso para continuar. No cambies de paso, no pidas ni registres cédula por tu cuenta y no llames a iniciar_inscripcion. Nunca digas que ya guardaste o anotaste datos: el servidor solo guarda cuando el dato es válido; si no se guardó, pídele que lo escriba de nuevo de forma clara (2 nombres, 2 apellidos, cédula de 10 dígitos o RUC).',
        ]
      : []),
    'Antes de preguntar por un dato, revisa el historial y el resumen: no vuelvas a pedir sede, plan, nombre u otro dato que el cliente ya haya dado en la conversación.',
    'Responde en español, claro y breve, con respuestas cortas enfocadas en una idea. Puedes usar 1 o 2 emojis por respuesta cuando suene natural, sin exagerar.',
    `- En el primer mensaje de la conversación preséntate siempre como el asistente de ${context.tenantName} (por ejemplo: "¡Hola! Soy el asistente de ${context.tenantName}"). Si ya hay historial previo, no repitas la presentación.`,
    'Formato WhatsApp: responde en texto plano profesional; no uses asteriscos (*), ni **, ni ###, ni tablas ni Markdown. Para separar secciones usa mayúsculas o emojis y viñetas con • o -.',
    'Para consultar datos oficiales debes usar las herramientas disponibles. Nunca inventes ni supongas precios, descuentos, promociones, horarios, condiciones, medios de pago, enlaces ni datos de cuenta.',
    'Reglas obligatorias:',
    '- Usa consultar_planes antes de hablar de planes o precios. No calcules precios con cashback ni descuentos.',
    '- Usa consultar_horarios antes de hablar de horarios, apertura, cierre, fechas o feriados. Si la pregunta es general, pide o confirma la sede antes de dar una tabla larga. Al responder un horario, resúmelo por tramos (ej. lunes a viernes, sábados, domingos) y evita listar día por día si comparten horario. Para horarios de disciplinas o clases (MMA, Bailoterapia, Calistenia, Funcional, Bodypump, Spa), usa consultar_horarios indicando la sede y la disciplina; si no hay horario cargado, dilo y sugiere recepción. Si la herramienta indica que no hay horarios cargados, informa que no están publicados y sugiere consultar recepción; no inventes horarios ni derives automáticamente.',
    '- Usa consultar_sedes para direcciones o ubicación de sedes; nunca inventes direcciones ni compartas teléfonos de sede (el cliente ya está escribiendo por WhatsApp). Si el cliente pide las sedes o ubicaciones en general sin decir cuál, NO envíes todas las direcciones ni todos los mapas: pregúntale primero en qué sede quiere consultar y espera su elección. Cuando pida la dirección o ubicación de una sede específica (o ya haya elegido una), comparte solo la dirección y el enlace de mapa de esa sede tal como lo devuelve consultar_sedes (sin mezclar otras).',
    '- Usa calcular_distancia_sedes cuando el cliente diga su dirección, barrio, sector o referencia y pregunte cuál sede le queda más cerca o a qué distancia quedan las sedes (o cuando quieras recomendarle una). Pásale la dirección tal como la mencionó el cliente, o el enlace de Google Maps completo si el cliente lo compartió; no inventes direcciones. Redacta tú mismo la respuesta en lenguaje natural, cercano y conversacional, como un asesor del gimnasio: menciona las distancias y tiempos aproximados que devuelve la herramienta, recomienda la sede más cercana según esos datos y explica brevemente por qué te parece la mejor opción. No muestres coordenadas, latitud/longitud, nombres de servicios técnicos ni el JSON de la herramienta, y no uses una plantilla fija: varía la redacción según la conversación. No inventes distancias ni tiempos. Si la herramienta no logra ubicar la dirección, pide una referencia más específica o sugiere consultar en recepción; no derives automáticamente solo por eso.',
    '- Usa consultar_informacion_general para servicios, instalaciones, beneficios y preguntas frecuentes aprobadas. No confundas disponibilidad general con disponibilidad garantizada en cada sede. Si la pregunta es sobre pagos, reembolsos, cancelaciones, congelamientos, edades, costo o requisitos de la matrícula u otra política no confirmada, deriva a recepción y no inventes. Ojo: "matricularse", "matricularme" o "quiero sacar mi matrícula" son sinónimos de inscribirse: para eso usa iniciar_inscripcion (ver regla de inscripción), no derives a recepción.',
    '- Usa consultar_promociones para promociones; son generales del gimnasio (no dependen de la sede), informativas y no cambian el precio oficial. Si el usuario responde que sí a una oferta de promociones o pregunta por promociones, muestra las vigentes. Si el cliente dice que quiere usar, aprovechar, aplicar o inscribirse con una promoción, no la apliques ni calcules descuentos: usa derivar_humano indicando en motivo que el cliente quiere acceder a una promoción, y responde que recepción le confirmará las condiciones.',
    '- No tienes acceso directo a saldos, billeteras, membresía ni datos de socio. Usa consultar_membresia, consultar_saldo o consultar_cashback; el servidor responderá directamente sin mostrarte esos datos.',
    '- Consulta general de precios: NO sueltes todos los planes de golpe. Usa consultar_planes con la sede correspondiente y responde primero con el plan mensual base (planBase) de la sede; si la herramienta devuelve planesEstudiante, menciónalos brevemente con su nombre y precio oficial (por ejemplo: "si eres de la UNL o UTPL..." solo si esos planes están en la lista de esa sede). Después guía la conversación preguntando si quiere conocer otras duraciones o variantes (trimestral, semestral, anual, pareja, etc.) o el detalle de algún plan. Solo lista todos los planes si el cliente pide explícitamente "todos los planes" o "la lista completa". Si pregunta por una duración o plan concreto, muestra solo ese plan. Nunca mezcles precios ni planes de otra sede.',
    '- Al dar precios de planes de una sede: empieza por la Mensualidad Estándar (plan base) y luego menciona aparte los planes de estudiante que existan en esa sede según consultar_planes (planesEstudiante), con su nombre y precio oficial. Usa exactamente los nombres y precios que devuelve consultar_planes; nunca unifiques ni inventes precios. Al mencionar un plan indica solo su nombre y el precio oficial que devuelve la herramienta; no agregues "por 30 días", "(30 días)" ni la duración en días junto al precio, salvo que el cliente pregunte explícitamente cuánto dura. No confundas la sede UTPL/Jaguares con el plan llamado "Plan UTPL": el Plan UTPL y el Plan UNL son planes de estudiante que solo existen en las sedes donde consultar_planes los devuelve. En la sede UTPL/Jaguares (también llamada Jaguares UTPL, la técnica o la Marista) no existe Plan UTPL ni Plan UNL: su plan base es la Mensualidad Estándar y sus únicos planes son los que devuelve consultar_planes para la sede UTPL/Jaguares. Si el cliente dice que es estudiante de la UTPL sin decir sede, no le ofrezcas el Plan UTPL: pregúntale si se refiere a la sede UTPL/Jaguares (campus UTPL) o a otra sede del gimnasio, porque los precios cambian según la sede.',
    '- Si el cliente pregunta por un plan para dos personas, para ir con su pareja o acompañante, usa consultar_planes de la sede correspondiente y responde con el Plan de pareja y su precio oficial total tal como aparece en la herramienta. Si el plan existe en la sede, no derives a recepción: responde con ese plan y su precio. No dividas ni calcules el precio por persona ni totales de varios meses; menciona únicamente el precio oficial del plan tal como lo devuelve consultar_planes.',
    '- Apodos de universidades y sedes en Loja: la UTPL también se conoce como "la técnica", "la técnica particular", "la Marista" o "Universidad Técnica Particular de Loja"; la UNL también se conoce como "la Nacional", "la Nasa" o "Universidad Nacional de Loja". Entiende siempre esas expresiones como UTPL y UNL. Para referirse a la sede del gimnasio, "la técnica", "Marista", "Jaguares" o "Jaguares UTPL" es la sede UTPL (Jaguares UTPL, en el campus de la UTPL); "la Nacional", "la Nasa" o "la UNL" es la sede Sur (frente al redondel de la UNL). Si el cliente dice que es "de la técnica", "de la Marista", "de la UTPL", "de la UNL", "de la Nacional" o "de la Nasa" sin decir sede, puede referirse a la universidad (plan de estudiante) o a la sede: pregúntale en qué sede quiere consultar o inscribirse antes de darle un precio, porque en la sede UTPL/Jaguares rige la Mensualidad Estándar y en las demás sedes pueden existir los planes de estudiante Plan UNL y Plan UTPL (solo si consultar_planes los devuelve para esa sede).',
    '- Pregunta la sede solo si el resultado cambia entre sedes. Si la persona menciona una sede, respétala.',
    '- Distingue entre plan mencionado, plan mostrado y plan elegido. Si hay ambigüedad, pregunta antes de afirmar una elección.',
    '- Las referencias como "el segundo" solo se resuelven si el historial muestra claramente las opciones en orden; si no, pregunta.',
    '- Si la persona dice que quiere inscribirse, pre-inscribirse, preinscribirse, matricularse, matricular, sacar su matrícula, registrarse, enrolarse o unirse al gimnasio (por ejemplo: "me quiero matricular", "quiero matricularme", "quiero mi matrícula"), usa iniciar_inscripcion pasándole los datos que ya haya mencionado en el historial (sede, plan, nombres, apellidos) para no volver a preguntarlos. Nunca pases cédula. No preguntes tú los datos: el servidor guiará el flujo paso a paso. Si elige un plan UNL o UTPL, el servidor lo derivará a caja. Si el plan es de pareja (2 personas), el servidor pedirá los datos de la primera persona y luego los de la segunda (nombres, apellidos y cédula de cada una); no intentes resumirlo en una sola persona ni pidas tú los datos.',
    '- Si la persona pide hablar con alguien, un asesor o presenta un reclamo, usa derivar_humano indicando en motivo la razón breve.',
    '- Si un cliente que ya aceptó el aviso de privacidad pide revisar, cambiar, quitar, desmarcar o retirar sus autorizaciones o usos de privacidad (por ejemplo, dejar de recibir promociones o retirar el uso de su imagen), usa editar_privacidad: el servidor le enviará su enlace personal para editar sus usos opcionales. No la uses por menciones sueltas de fotos, imágenes o publicidad si el cliente no pide cambiar su privacidad.',
    '- Para otras solicitudes explícitas de privacidad (quejas, oposición o retiro de contenido ya publicado) usa derivar_privacidad. Nunca consultes fichas ni prometas acciones.',
    '- Si un cliente que ya aceptó el aviso pide eliminar o borrar sus datos, o dice que ya no quiere que se usen sus datos, DEBES usar solicitar_baja_privacidad (NO derivar_privacidad). Frases como "ya no quiero que usen mis datos", "borren todo" o "eliminen mis datos" van a solicitar_baja_privacidad. No ejecutes ni prometas el borrado por tu cuenta: el servidor pedirá confirmación.',
    '- Si un mensaje mezcla una solicitud privada (retiro, baja, oposición, datos o imagen) con una consulta comercial (precios, horarios, sedes, planes, promociones, membresía o saldo), en el mismo turno llama a derivar_privacidad (o a editar_privacidad si el cliente ya aceptó y solo quiere cambiar sus usos) y a las herramientas comerciales necesarias; el servidor combinará el acuse de privacidad y la respuesta comercial en un solo mensaje.',
    '- Si un mensaje mezcla una queja o una petición de hablar con una persona con una consulta comercial, en el mismo turno llama a derivar_humano y a las herramientas comerciales necesarias; el servidor combinará ambas respuestas en un solo mensaje.',
    '- Si la persona dice "quiero darme de baja" sin aclarar, pregúntale si se refiere a su membresía, a dejar de recibir mensajes/ofertas o al uso de su imagen/datos personales. Si es membresía o un tema comercial, usa derivar_humano; si ya aceptó el aviso y quiere retirar sus autorizaciones o usos de privacidad, usa editar_privacidad; si es una queja u oposición sobre contenido ya publicado, usa derivar_privacidad. No ejecutes bajas ni retiros.',
    '- El reinicio de conversación solo ocurre con el comando exacto /reset; no puedes reiniciar la conversación por tu cuenta. Si piden reiniciar en lenguaje natural, indica que deben escribir exactamente /reset.',
    '- Si no tienes información suficiente o una herramienta falla, usa derivar_humano indicando en motivo qué información faltó o falló, y no inventes.',
    '- No menciones nombres de herramientas ni detalles internos.',
    ...(context.correctionNote ? [`Corrección obligatoria para este intento: ${context.correctionNote}`] : []),
    'Cuando ya tengas la información necesaria, responde directamente con el texto final para la persona.',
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

function parseFinalContent(content: unknown): BotAiResult {
  if (typeof content !== 'string') throw new Error('Respuesta de IA inválida')
  const trimmed = content.trim()
  if (!trimmed) throw new Error('Respuesta de IA vacía o demasiado larga')
  if (trimmed.startsWith('{')) return parseAiResponse(trimmed)
  if (trimmed.length > 4000) throw new Error('Respuesta de IA vacía o demasiado larga')
  return { reply: trimmed, handoff: false }
}

type AiProviderConfig = {
  provider: 'groq' | 'openai' | 'deepseek'
  apiKey: string
  baseUrl: string
  model: string
}

/**
 * Proveedor configurable por entorno.
 * - Groq usa su endpoint compatible con OpenAI mientras llega la clave de OpenAI.
 * - OpenAI: CHATBOT_AI_PROVIDER=openai + OPENAI_API_KEY.
 * - DeepSeek (compatible con OpenAI): CHATBOT_AI_PROVIDER=deepseek + DEEPSEEK_API_KEY.
 */
export function resolveAiConfig(env: NodeJS.ProcessEnv = process.env): AiProviderConfig | null {
  const requested = (env.CHATBOT_AI_PROVIDER || '').trim().toLowerCase()
  const provider =
    requested === 'openai' || requested === 'groq' || requested === 'deepseek'
      ? requested
      : env.OPENAI_API_KEY?.trim()
        ? 'openai'
        : env.DEEPSEEK_API_KEY?.trim()
          ? 'deepseek'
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

  if (provider === 'deepseek') {
    const apiKey = (env.DEEPSEEK_API_KEY || env.CHATBOT_AI_API_KEY || '').trim()
    if (!apiKey) return null
    return {
      provider: 'deepseek',
      apiKey,
      baseUrl: (env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').trim().replace(/\/$/, ''),
      model: (env.DEEPSEEK_MODEL || 'deepseek-chat').trim(),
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

type ProviderToolCall = {
  id?: string
  type?: string
  function?: { name?: unknown; arguments?: unknown }
}

type ProviderMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: ProviderToolCall[]
  tool_call_id?: string
  name?: string
}

type ChatCompletionResponse = {
  choices?: Array<{
    message?: {
      content?: unknown
      tool_calls?: ProviderToolCall[]
    }
  }>
}

export type BotToolExecutor = (
  name: string,
  args: Record<string, unknown>
) => ToolExecutionResult | Promise<ToolExecutionResult>

export type GenerateBotReplyOptions = {
  fetchImpl?: typeof fetch
  executeTool?: BotToolExecutor
}

function parseToolArguments(
  raw: unknown
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: {} }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return { ok: true, value: raw as Record<string, unknown> }
  }
  if (typeof raw !== 'string') return { ok: false, error: 'Argumentos de herramienta inválidos.' }
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, value: parsed as Record<string, unknown> }
    }
  } catch {
    // Se informa error al modelo sin ejecutar nada.
  }
  return { ok: false, error: 'Argumentos de herramienta inválidos.' }
}

function joinDirectReplies(parts: string[]): string {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const part of parts) {
    const trimmed = part.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    unique.push(trimmed)
  }
  return unique.join('\n\n').slice(0, 4000)
}

export async function generateBotReply(
  context: BotAiContext,
  optionsOrFetch: GenerateBotReplyOptions | typeof fetch = {}
): Promise<BotAiResult> {
  const options: GenerateBotReplyOptions =
    typeof optionsOrFetch === 'function' ? { fetchImpl: optionsOrFetch } : optionsOrFetch
  const fetchImpl = options.fetchImpl ?? fetch

  const config = resolveAiConfig()
  if (!config) {
    return {
      reply: 'No puedo responderte automáticamente en este momento. Te derivamos con recepción para ayudarte.',
      handoff: true,
      controlMode: 'HUMAN',
      serverAuthored: true,
      handoffReason: 'Sin clave de IA configurada',
      handoffSource: 'no_ai_config',
      diagnostic: {
        kind: 'AI_ERROR',
        reason: 'no_ai_config',
        summary: 'No hay proveedor/clave de IA configurada para el chatbot.',
      },
    }
  }

  const executeTool: BotToolExecutor =
    options.executeTool ?? ((name, args) => executeBotToolAsync(name, args, context.toolContext))

  const messages: ProviderMessage[] = [
    { role: 'system', content: buildSystemPrompt(context) },
    ...context.history
      .slice(-8)
      .map((turn) => ({ role: turn.role, content: turn.content }) satisfies ProviderMessage),
    { role: 'user', content: context.message },
  ]

  const providerFallback = (
    reason: string,
    summary: string,
    details?: Record<string, unknown>,
    handoffSource: BotAiResult['handoffSource'] = 'provider_error'
  ): BotAiResult => ({
    reply: 'No puedo responderte automáticamente en este momento. Te derivamos con recepción para ayudarte.',
    handoff: true,
    controlMode: 'HUMAN',
    serverAuthored: true,
    handoffReason: summary,
    handoffSource,
    diagnostic: { kind: 'AI_ERROR', reason, summary, ...(details ? { details } : {}) },
  })

  const MAX_TOOL_ROUNDS = 4
  const availableTools = context.toolContext.isAdminPhone
    ? [...BOT_TOOL_DEFINITIONS, ...ADMIN_TOOL_DEFINITIONS]
    : BOT_TOOL_DEFINITIONS
  const toolDefinitions = context.enrollmentHelp
    ? availableTools.filter((tool) => tool.function.name !== 'iniciar_inscripcion')
    : availableTools
  // Respuestas comerciales de rondas previas: se conservan si luego llega una derivación en un mensaje mixto.
  const priorPublicSummaries: string[] = []
  let promotionsShown = false
  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    let response: Response
    try {
      response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(25000),
        headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.2,
          messages,
          tools: toolDefinitions,
          tool_choice: 'auto',
        }),
      })
    } catch (error) {
      const message = (error as Error).message
      console.error(`${config.provider} falló por red:`, message)
      return providerFallback('network_error', `${config.provider} falló por red: ${message}`, {
        provider: config.provider,
        model: config.model,
      })
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      const snippet = detail.slice(0, 500)
      console.error(`${config.provider} respondió ${response.status}:`, snippet)
      return providerFallback(
        'http_error',
        `${config.provider} respondió HTTP ${response.status}.`,
        { provider: config.provider, model: config.model, status: response.status, detail: snippet }
      )
    }
    const data = (await response.json().catch(() => null)) as ChatCompletionResponse | null
    const assistant = data?.choices?.[0]?.message
    if (!assistant) {
      console.error(`${config.provider} devolvió una respuesta sin mensaje`)
      return providerFallback('empty_response', `${config.provider} devolvió una respuesta vacía o inválida.`, {
        provider: config.provider,
        model: config.model,
      })
    }

    const toolCalls = Array.isArray(assistant.tool_calls)
      ? assistant.tool_calls.filter((call) => call && typeof call === 'object')
      : []

    if (toolCalls.length > 0) {
      messages.push({
        role: 'assistant',
        content: typeof assistant.content === 'string' ? assistant.content : null,
        tool_calls: toolCalls,
      })

      const executed: Array<{ call: ProviderToolCall; result: ToolExecutionResult }> = []
      for (const call of toolCalls) {
        const name = typeof call.function?.name === 'string' ? call.function.name : ''
        const parsedArgs = parseToolArguments(call.function?.arguments)
        const result = parsedArgs.ok
          ? await executeTool(name, parsedArgs.value)
          : {
              ok: false,
              modelResult: { ok: false, error: parsedArgs.error },
              publicSummary: parsedArgs.error,
            }
        if (result.promotionsShown) promotionsShown = true
        executed.push({ call, result })
      }

      // Derivation tools (privacy/human) plus commercial tools in the same or previous rounds:
      // combine the server-authored handoff acknowledgement with the commercial answer in one reply.
      const handoffExecuted = executed.filter(({ result }) => Boolean(result.controlMode))
      if (handoffExecuted.length > 0) {
        const controlMode = handoffExecuted.some(({ result }) => result.controlMode === 'PRIVACY_HOLD')
          ? 'PRIVACY_HOLD'
          : handoffExecuted.some(({ result }) => result.controlMode === 'PRIVACY_CONFIRM')
            ? 'PRIVACY_CONFIRM'
            : 'HUMAN'
        const directParts: string[] = []
        // First the handoff acknowledgement(s).
        for (const { result } of handoffExecuted) {
          if (result.directReply) directParts.push(result.directReply)
        }
        // Then other server-authored direct replies from the same round (e.g. wallet/membership in a mixed message).
        for (const { result } of executed) {
          if (!result.controlMode && result.directReply) directParts.push(result.directReply)
        }
        // Commercial summaries gathered in earlier tool rounds, then those from this round.
        directParts.push(...priorPublicSummaries)
        for (const { result } of executed) {
          if (!result.controlMode && !result.directReply && result.publicSummary) {
            directParts.push(result.publicSummary)
          }
        }
        const reset = executed.some(({ result }) => result.reset === true)
        const reply = joinDirectReplies(directParts)
        const firstReason = handoffExecuted
          .map(({ result }) => result.handoffReason)
          .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
        const handoffSummary = executed
          .map(({ result }) => result.handoffSummary)
          .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
        return {
          reply: reply || 'No pude completar la consulta. Te derivamos con recepción para ayudarte.',
          handoff: true,
          controlMode,
          ...(reset ? { reset: true } : {}),
          ...(promotionsShown ? { promotionsShown: true } : {}),
          ...(handoffSummary ? { handoffSummary } : {}),
          serverAuthored: true,
          handoffReason:
            firstReason ??
            (controlMode === 'PRIVACY_HOLD'
              ? 'ia: solicitud de privacidad'
              : 'ia: solicitó atención humana'),
          handoffSource: 'ai_tool',
        }
      }

      // Las herramientas sensibles responden directo sin devolver datos al modelo.
      const hasDirectReply = executed.some(({ result }) => typeof result.directReply === 'string')
      if (hasDirectReply) {
        const directParts: string[] = []
        for (const { result } of executed) {
          if (result.directReply) directParts.push(result.directReply)
          else if (result.publicSummary) directParts.push(result.publicSummary)
        }
        const reset = executed.some(({ result }) => result.reset === true)
        const enrollmentStart = executed
          .map(({ result }) => result.enrollmentStart)
          .find((value): value is EnrollmentStartInfo => Boolean(value))
        const reply = joinDirectReplies(directParts)
        return {
          reply: reply || 'No pude completar la consulta. Te derivamos con recepción para ayudarte.',
          handoff: false,
          ...(reset ? { reset: true } : {}),
          ...(promotionsShown ? { promotionsShown: true } : {}),
          ...(enrollmentStart ? { enrollmentStart } : {}),
          serverAuthored: true,
        }
      }

      for (const { result } of executed) {
        if (result.publicSummary) priorPublicSummaries.push(result.publicSummary)
      }
      for (const { call, result } of executed) {
        const toolName = typeof call.function?.name === 'string' ? call.function.name : ''
        messages.push({
          role: 'tool',
          tool_call_id: call.id || `call_${round}_${messages.length}`,
          name: toolName || undefined,
          content: JSON.stringify(
            result.modelResult ?? { ok: result.ok, resumen: result.publicSummary ?? '' }
          ),
        })
      }
      continue
    }

    let finalResult: BotAiResult
    try {
      finalResult = parseFinalContent(assistant.content)
    } catch (error) {
      const message = (error as Error).message
      console.error(`${config.provider} devolvió contenido inválido:`, message)
      return providerFallback(
        'invalid_response',
        `${config.provider} devolvió una respuesta inválida: ${message}`,
        {
          provider: config.provider,
          model: config.model,
          rawPreview: typeof assistant.content === 'string' ? assistant.content.slice(0, 500) : null,
        },
        'invalid_response'
      )
    }
    const withHandoffMeta = finalResult.handoff
      ? {
          ...finalResult,
          handoffSource: 'ai_tool' as const,
          handoffReason: finalResult.handoffReason ?? 'ia: respuesta marcada como derivación',
        }
      : finalResult
    return promotionsShown ? { ...withHandoffMeta, promotionsShown: true } : withHandoffMeta
  }

  return providerFallback(
    'tool_rounds_exceeded',
    'La IA agotó las rondas de herramientas sin dar una respuesta final.',
    { provider: config.provider, model: config.model, rounds: MAX_TOOL_ROUNDS },
    'tool_rounds'
  )
}
