import type { OfficialBranchCatalog, OfficialCatalog, OfficialPlan } from './catalog'
import {
  defaultBranchSettings,
  WEEK_DAYS,
  type BranchSettings,
  type ChatbotSettings,
} from './settings'

export type SimulatorIntent =
  | 'privacy'
  | 'human'
  | 'greeting'
  | 'plans'
  | 'plan'
  | 'plan_options'
  | 'hours'
  | 'unknown'

export type SimulatorResult = {
  intent: SimulatorIntent
  reply: string
  branchId: string | null
  planId?: string
  officialPrice?: string
  dryRun: true
  ai: false
}

export type SimulatorInput = {
  message: string
  branchId?: string | null
  settings: ChatbotSettings
  catalog: OfficialCatalog
}

const DURATION_ALIASES: { min: number; max: number; words: string[] }[] = [
  { min: 1, max: 7, words: ['diario', 'dia', 'pase diario'] },
  { min: 25, max: 35, words: ['mensual', 'mensualidad', 'mes', 'mensuales'] },
  { min: 80, max: 100, words: ['trimestral', 'trimestre', '3 meses', 'tres meses'] },
  { min: 170, max: 195, words: ['semestral', 'semestre', '6 meses', 'seis meses'] },
  { min: 350, max: 375, words: ['anual', 'ano', '12 meses', 'doce meses'] },
]

const GENERIC_BRANCH_TERMS = [
  'sede', 'sedes', 'sucursal', 'gimnasio', 'titanus', 'club', 'demo', 'prueba', 'local',
]

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function padded(value: string): string {
  return ` ${value} `
}

function includesAny(text: string, words: string[]): boolean {
  const haystack = padded(text)
  return words.some((word) => haystack.includes(` ${word} `))
}

function findMentionedBranches(text: string, catalog: OfficialCatalog): OfficialBranchCatalog[] {
  const haystack = padded(text)
  const fullMatches = catalog.branches.filter((branch) => {
    const fullName = normalize(branch.name)
    const code = normalize(branch.code)
    return (!!fullName && haystack.includes(` ${fullName} `)) || (!!code && haystack.includes(` ${code} `))
  })
  if (fullMatches.length > 0) return fullMatches

  const matches = catalog.branches.filter((branch) => {
    const terms = [normalize(branch.name), normalize(branch.code)]
      .flatMap((term) => term.split(' '))
      .filter((term) => term.length >= 3 && !GENERIC_BRANCH_TERMS.includes(term))
    return terms.some((term) => haystack.includes(` ${term} `))
  })
  return Array.from(new Map(matches.map((branch) => [branch.id, branch])).values())
}

function findBranch(catalog: OfficialCatalog, branchId?: string | null): OfficialBranchCatalog | null {
  if (!branchId) return null
  return catalog.branches.find((branch) => branch.id === branchId) ?? null
}

function branchListText(catalog: OfficialCatalog): string {
  return catalog.branches.map((branch) => branch.name).join(', ')
}

function settingsForBranch(settings: ChatbotSettings, branchId: string | null): BranchSettings {
  const found = branchId ? settings.branches.find((branch) => branch.branchId === branchId) : null
  return found ?? defaultBranchSettings(branchId ?? '')
}

function plansListText(branch: OfficialBranchCatalog, currency: string): string {
  return branch.plans
    .map((plan) => `• ${plan.name} — USD ${plan.price} (${plan.durationDays} días)`)
    .join('\n')
}

function planMatchesDurations(plan: OfficialPlan, text: string): boolean {
  return DURATION_ALIASES.some(
    (alias) => plan.durationDays >= alias.min && plan.durationDays <= alias.max && includesAny(text, alias.words)
  )
}

function planFullNameMatches(plan: OfficialPlan, text: string): boolean {
  const name = normalize(plan.name)
  return !!name && padded(text).includes(` ${name} `)
}

export function runDemoSimulator(input: SimulatorInput): SimulatorResult {
  const message = input.message.trim()
  const text = normalize(message)
  const selectedBranch = findBranch(input.catalog, input.branchId)
  const base = { branchId: selectedBranch?.id ?? null, dryRun: true as const, ai: false as const }

  if (!text) {
    return { ...base, intent: 'unknown', reply: 'Escríbeme una consulta sobre planes o horarios.' }
  }

  // Las solicitudes de privacidad nunca pasan por IA ni por el flujo comercial.
  if (/\b(privacidad|datos personales|mis datos|retir\w*|elimin\w*|borrar\w*|foto|fotos|imagen|publicidad|consentimiento)\b/.test(text)) {
    return {
      ...base,
      intent: 'privacy',
      reply: 'Recibimos tu solicitud de privacidad. La derivamos a recepción para atenderla sin usar inteligencia artificial. No compartas documentos sensibles por este medio.',
    }
  }

  if (/\b(hablar con|persona|humano|humana|asesor|recepcion|reclamo|queja)\b/.test(text)) {
    return {
      ...base,
      intent: 'human',
      reply: 'Te derivamos con recepción para que una persona te atienda.',
    }
  }

  const greetingWords = text.split(' ').filter(Boolean)
  if (greetingWords.length <= 3 && greetingWords.every((word) => ['hola', 'buenas', 'buenos', 'dias', 'tardes', 'noches', 'hey'].includes(word))) {
    const branches = input.catalog.branches.length > 1 ? ` ¿En qué sede te encuentras: ${branchListText(input.catalog)}?` : ''
    return {
      ...base,
      intent: 'greeting',
      reply: `¡Hola! Puedo ayudarte con planes y horarios.${branches}`,
    }
  }

  const mentionedBranches = findMentionedBranches(text, input.catalog)
  const mentionedBranch = mentionedBranches.length === 1 ? mentionedBranches[0] : null
  const conversationBranch = mentionedBranch ?? selectedBranch

  function askForBranch(intent: SimulatorIntent): SimulatorResult {
    if (mentionedBranches.length > 1) {
      return {
        ...base,
        intent,
        reply: `Mencionaste más de una sede. ¿En cuál quieres consultar: ${branchListText(input.catalog)}?`,
      }
    }
    return {
      ...base,
      intent,
      reply: `¿En qué sede quieres consultar? ${branchListText(input.catalog)}`,
    }
  }

  // 1) Planes oficiales: los precios siempre salen de ALLCRM.
  const asksPlanInfo = includesAny(text, [
    'precio', 'precios', 'plan', 'planes', 'cuanto cuesta', 'cuanto vale', 'costo', 'tarifa',
    'mensualidad', 'inscripcion', 'mensual', 'trimestral', 'semestral', 'anual', 'diario',
    'trimestre', 'semestre', 'mes', 'ano',
  ])
  if (asksPlanInfo) {
    if (mentionedBranches.length > 1) {
      return {
        ...base,
        intent: 'plans',
        reply: `Mencionaste más de una sede. ¿En cuál quieres consultar: ${branchListText(input.catalog)}?`,
      }
    }
    const effectiveBranch =
      mentionedBranch ?? selectedBranch ?? (input.catalog.branches.length === 1 ? input.catalog.branches[0] : null)
    if (!effectiveBranch) {
      return {
        ...base,
        intent: 'plans',
        reply: `¿En qué sede quieres consultar? ${branchListText(input.catalog)}`,
      }
    }
    return planReplyForBranch(effectiveBranch, text, input.catalog.currency)
  }

  // 2) Horarios por sede.
  if (includesAny(text, ['horario', 'horarios', 'abren', 'cierran', 'hora', 'horas'])) {
    if (mentionedBranches.length > 1) return askForBranch('hours')
    const branch = conversationBranch ?? (input.catalog.branches.length === 1 ? input.catalog.branches[0] : null)
    if (!branch) return askForBranch('hours')
    const branchSettings = settingsForBranch(input.settings, branch.id)
    if (!branchSettings.hours.some(Boolean)) {
      return {
        ...base,
        branchId: branch.id,
        intent: 'hours',
        reply: `No hay horarios cargados para ${branch.name}. Consulta el horario vigente en recepción.`,
      }
    }
    const schedule = WEEK_DAYS.map((day, index) => `${day}: ${branchSettings.hours[index] || 'Cerrado'}`).join('\n')
    return { ...base, branchId: branch.id, intent: 'hours', reply: `Horarios de ${branch.name}:\n${schedule}` }
  }

  return {
    ...base,
    intent: 'human',
    reply: 'No tengo esa información en el catálogo oficial. Te derivo con recepción.',
  }
}

function planReplyForBranch(
  branch: OfficialBranchCatalog,
  text: string,
  currency: string
): SimulatorResult {
  const base = { branchId: branch.id, dryRun: true as const, ai: false as const }

  if (branch.plans.length === 0) {
    return {
      ...base,
      intent: 'plans',
      reply: `No hay planes oficiales activos para ${branch.name}. Consulta en recepción.`,
    }
  }

  const fullNameMatches = branch.plans.filter((plan) => planFullNameMatches(plan, text))
  const matches =
    fullNameMatches.length > 0
      ? fullNameMatches
      : branch.plans.filter((plan) => planMatchesDurations(plan, text))

  if (matches.length === 1) {
    const plan = matches[0]
    return {
      ...base,
      intent: 'plan',
      planId: plan.id,
      officialPrice: plan.price,
      reply: `${branch.name} · ${plan.name} · USD ${plan.price} · duración ${plan.durationDays} días. Precio oficial vigente en ALLCRM.`,
    }
  }

  if (matches.length > 1) {
    return {
      ...base,
      intent: 'plan_options',
      reply: `En ${branch.name} hay varias opciones que coinciden:\n${matches
        .map((plan) => `• ${plan.name} — USD ${plan.price} (${plan.durationDays} días)`)
        .join('\n')}\n¿Cuál te interesa?`,
    }
  }

  return {
    ...base,
    intent: 'plans',
    reply: `Planes oficiales de ${branch.name} (${currency}):\n${plansListText(branch, currency)}`,
  }
}
