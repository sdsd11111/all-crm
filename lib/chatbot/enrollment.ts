import { resolveBranchByAlias, type OfficialBranchCatalog, type OfficialCatalog, type OfficialPlan } from './catalog'
import { isValidEcuadorianCedula, normalizeCedula } from '../cedula'
import { isCouplePlanName } from '../couple-plan'
import type { getChatbotDb } from './db'

type ChatbotDb = ReturnType<typeof getChatbotDb>

export type EnrollmentStep =
  | 'SEDE'
  | 'PLAN'
  | 'NOMBRES'
  | 'APELLIDOS'
  | 'CEDULA'
  | 'PAREJA_NOMBRES'
  | 'PAREJA_APELLIDOS'
  | 'PAREJA_CEDULA'
  | 'PAGO'
  | 'BANCO'
  | 'CAPTURA'
export type EnrollmentPaymentMethod = 'CASH' | 'TRANSFER'

export type EnrollmentBank = {
  id: string
  name: string
  accountType: string
  accountNumber: string
  holder: string
  taxId: string
  email: string
}

type EnrollmentBankProfile = {
  holder: string
  taxId: string
  email: string
  accounts: Record<'loja' | 'pichincha', string>
}

/**
 * Datos de transferencia por sede:
 * - Centro usa las cuentas de TITANUS FITNESS.
 * - Sur y Jaguares/UTPL usan las cuentas de LINE FIT.
 */
const TITANUS_BANK_PROFILE: EnrollmentBankProfile = {
  holder: 'TITANUS FITNESS',
  taxId: '1191795615001',
  email: 'titanusfitness@gmail.com',
  accounts: {
    loja: '2903399921',
    pichincha: '2100320792',
  },
}

const LINE_FIT_BANK_PROFILE: EnrollmentBankProfile = {
  holder: 'LINE FIT',
  taxId: '1191797407001',
  email: 'titanusfitness@gmail.com',
  accounts: {
    loja: '2904256397',
    pichincha: '2100321037',
  },
}

function resolveEnrollmentBankProfile(branchNameOrCode?: string | null): EnrollmentBankProfile {
  const normalized = normalizeEnrollmentText(branchNameOrCode ?? '')
  if (/\b(centro|matriz)\b/.test(normalized)) return TITANUS_BANK_PROFILE
  return LINE_FIT_BANK_PROFILE
}

/** Devuelve las dos cuentas (Banco de Loja y Banco de Pichincha) según la sede del gimnasio. */
export function getEnrollmentBanks(branchNameOrCode?: string | null): EnrollmentBank[] {
  const profile = resolveEnrollmentBankProfile(branchNameOrCode)
  return [
    {
      id: 'loja',
      name: 'Banco de Loja',
      accountType: 'Cuenta corriente',
      accountNumber: profile.accounts.loja,
      holder: profile.holder,
      taxId: profile.taxId,
      email: profile.email,
    },
    {
      id: 'pichincha',
      name: 'Banco de Pichincha',
      accountType: 'Cuenta corriente',
      accountNumber: profile.accounts.pichincha,
      holder: profile.holder,
      taxId: profile.taxId,
      email: profile.email,
    },
  ]
}

/** Marcador técnico interno cuando el cliente envía una imagen/documento como comprobante. */
export const ENROLLMENT_CAPTURE_MARKER = '[comprobante]'

/** Link fijo de pago con Ahorita (Banco de Loja) para el flujo de transferencia. */
export const ENROLLMENT_AHORITA_PAYMENT_URL =
  'https://ahorita.bancodeloja.fin.ec/pay?48CAC6543C3A4256A3C6DC79BBC7003CD36F0451'

/** Solo las transferencias al Banco de Loja llevan el botón/link de Ahorita. */
export function isAhoritaBankName(bankName?: string | null): boolean {
  return normalizeEnrollmentText(bankName ?? '') === 'banco de loja'
}

export type EnrollmentDraftState = {
  step: string
  branchId: string | null
  branchName: string | null
  planId: string | null
  planName: string | null
  planPrice: string | null
  planDurationDays: number | null
  nombres: string | null
  apellidos: string | null
  cedula: string | null
  partnerNombres?: string | null
  partnerApellidos?: string | null
  partnerCedula?: string | null
  paymentMethod: string | null
  bankName?: string | null
}

export type EnrollmentStartInfo = {
  step: EnrollmentStep
  branchId: string | null
  branchName: string | null
  planId: string | null
  planName: string | null
  planPrice: string | null
  planDurationDays: number | null
  nombres: string | null
  apellidos: string | null
}

export type EnrollmentStartResult =
  | { kind: 'start'; reply: string; start: EnrollmentStartInfo }
  | { kind: 'blocked'; reply: string; handoffReason: string; handoffSummary: string }
  | { kind: 'no_plans'; reply: string }

export type ProcessEnrollmentResult =
  | { kind: 'continue'; reply: string; historyLabel: string; bankName?: string | null }
  | {
      kind: 'help'
      step: EnrollmentStep
      prompt: string
      historyLabel: string
    }
  | {
      /** Pre-inscripción registrada: se avisa a recepción sin bloquear la conversación. */
      kind: 'registered'
      reply: string
      historyLabel: string
      handoffReason: string
      handoffSummary: string
      incidentReason: 'preinscripcion_registrada'
    }
  | {
      kind: 'handoff'
      reply: string
      historyLabel: string
      handoffReason: string
      handoffSummary: string
      incidentReason:
        | 'preinscripcion_registrada'
        | 'preinscripcion_plan_caja'
        | 'preinscripcion_cedula_duplicada'
        | 'preinscripcion_sync_cliente_fallida'
    }
  | {
      /** El formulario nativo llegó con datos inválidos/incompletos; se pide corregir/reintentar. */
      kind: 'invalid'
      reply: string
      historyLabel: string
    }

export const ENROLLMENT_HISTORY_LABEL = '[pre-inscripción]'

/** Palabras que nunca forman parte de un nombre/apellido real (vienen de instrucciones o metadatos). */
const NON_NAME_WORDS = new Set([
  'apellido',
  'apellidos',
  'nombre',
  'nombres',
  'cedula',
  'ruc',
  'documento',
  'identificacion',
  'datos',
  'hola',
  'buenas',
  'buenos',
  'dias',
  'dia',
  'tardes',
  'noches',
  'gracias',
  'quiero',
  'inscribirme',
  'inscribir',
  'inscripcion',
  'matricular',
  'matricularme',
  'matricula',
  'preinscribirme',
  'plan',
  'pagar',
  'pago',
  'numero',
  'telefono',
  'celular',
  'correo',
  'favor',
  'porfa',
  'por',
  'para',
  'ok',
  'okey',
  'listo',
  'entonces',
  'bueno',
])

/** Palabras de relleno que se ignoran al extraer nombres de una frase/audio largo. */
const NAME_FILLER_WORDS = new Set([
  ...NON_NAME_WORDS,
  'el',
  'la',
  'los',
  'las',
  'un',
  'una',
  'de',
  'del',
  'con',
  'y',
  'e',
  'soy',
  'me',
  'llamo',
  'mi',
  'mis',
  'su',
  'sus',
  'son',
  'es',
  'que',
  'aqui',
  'estoy',
  'saludos',
  'tengo',
  'quiero',
  'de',
  'del',
  'al',
  'se',
  'lo',
  'le',
  'porfa',
  'gracias',
  'inscribirme',
  'inscripcion',
  'registrar',
  'registrarme',
  'alta',
])

function hasNonNameWord(words: string[]): boolean {
  return words.some((word) => NON_NAME_WORDS.has(normalizeEnrollmentText(word)))
}

/**
 * Extrae una cédula ecuatoriana válida aunque el mensaje traiga texto alrededor
 * o el número venga como RUC de persona natural (cédula + 001, 13 dígitos).
 */
export function extractEcuadorianCedula(raw: string): string | null {
  const text = String(raw ?? '')
  const digitGroups = text.match(/\d+/g) ?? []
  // Primero RUC de 13 dígitos (cédula + 001 u otro establecimiento): usar los primeros 10.
  for (const digits of digitGroups) {
    if (digits.length === 13) {
      const candidate = digits.slice(0, 10)
      if (isValidEcuadorianCedula(candidate)) return candidate
    }
  }
  // Luego cédula de 10 dígitos (aunque el mensaje diga "con RUC 001" aparte).
  for (const digits of digitGroups) {
    if (digits.length === 10 && isValidEcuadorianCedula(digits)) return digits
  }
  return null
}

export type EnrollmentIdentityExtraction = {
  nombres: string | null
  apellidos: string | null
  cedula: string | null
  tokens: string[]
}

/**
 * Interpreta un mensaje/audio que puede traer varios datos juntos:
 * "Me llamo César Augusto Reyes Jaramillo, cédula 1103421531 con RUC 001".
 * Ignora muletillas y números; devuelve nombres/apellidos/cédula cuando los reconoce.
 */
export function parseEnrollmentIdentityFromMessage(raw: string): EnrollmentIdentityExtraction {
  const text = String(raw ?? '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/g, ' ')
    .trim()
  const tokens = text
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => !NAME_FILLER_WORDS.has(normalizeEnrollmentText(word)) && word.length >= 2)
  const cedula = extractEcuadorianCedula(raw)
  if (tokens.length >= 4) {
    const nombres = normalizeEnrollmentPersonName(tokens.slice(0, 2).join(' '))
    const apellidos = normalizeEnrollmentPersonName(tokens.slice(2, 4).join(' '))
    if (nombres && apellidos) return { nombres, apellidos, cedula, tokens }
  }
  return { nombres: null, apellidos: null, cedula, tokens }
}

const ORDINALS: Record<string, number> = {
  primero: 1,
  primera: 1,
  segundo: 2,
  segunda: 2,
  tercero: 3,
  tercera: 3,
  cuarto: 4,
  cuarta: 4,
  quinto: 5,
  quinta: 5,
  sexto: 6,
  septimo: 7,
  octavo: 8,
  noveno: 9,
  decimo: 10,
}

export function normalizeEnrollmentText(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Frases con las que el cliente pide inscribirse o matricularse (sinónimos). */
const ENROLLMENT_START_PHRASES = new Set([
  'quiero inscribirme',
  'quiero preinscribirme',
  'quiero pre inscribirme',
  'quiero registrarme',
  'quiero matricularme',
  'quiero matricular',
  'quiero enrolarme',
  'me quiero inscribir',
  'me quiero preinscribir',
  'me quiero registrar',
  'me quiero matricular',
  'me quiero enrolar',
  'inscribirme',
  'preinscribirme',
  'matricularme',
])

export function isEnrollmentStartPhrase(raw: string): boolean {
  return ENROLLMENT_START_PHRASES.has(normalizeEnrollmentText(raw))
}

/** Los planes UNL y UTPL solo se inscriben en caja con verificación de estudiante. */
export function isInPersonOnlyPlan(planName: string): boolean {
  return /\b(unl|utpl)\b/.test(normalizeEnrollmentText(planName))
}

export function enrollmentPaymentLabel(method: string | null | undefined): string {
  return method === 'TRANSFER' ? 'Transferencia (con captura o comprobante)' : 'Efectivo en caja'
}

export function buildEnrollmentSedePrompt(catalog: OfficialCatalog): string {
  const list = catalog.branches.map((branch, index) => `${index + 1}. ${branch.name}`).join('\n')
  return `¡Genial! Te ayudo con tu pre-inscripción. ¿En qué sede quieres inscribirte?\n${list}\nResponde con el nombre de la sede.`.trim()
}

export function buildEnrollmentPlanPrompt(branch: OfficialBranchCatalog): string {
  if (branch.plans.length === 0) {
    return `No hay planes activos cargados para ${branch.name}. Consulta en recepción.`
  }
  const lines = branch.plans
    .map((plan, index) => `${index + 1}. ${plan.name} — USD ${plan.price}`)
    .join('\n')
  return `Estos son los planes disponibles en ${branch.name}:\n${lines}\nEscribe el número o el nombre del plan que quieres.`
}

export function buildEnrollmentNamesPrompt(): string {
  return 'Escribe tus nombres completos (2 nombres). Por ejemplo: Juan Carlos.'
}

export function buildEnrollmentSurnamesPrompt(): string {
  return 'Ahora escribe tus apellidos completos (2 apellidos). Por ejemplo: Pérez Gómez.'
}

export function buildEnrollmentCedulaPrompt(): string {
  return 'Escribe tu cédula ecuatoriana (10 dígitos, solo números).'
}

export function buildPartnerNamesPrompt(): string {
  return 'Ahora escribe los nombres completos de la segunda persona (2 nombres). Por ejemplo: María Fernanda.'
}

export function buildPartnerSurnamesPrompt(): string {
  return 'Ahora escribe los apellidos completos de la segunda persona (2 apellidos). Por ejemplo: López Torres.'
}

export function buildPartnerCedulaPrompt(): string {
  return 'Escribe la cédula ecuatoriana de la segunda persona (10 dígitos, solo números).'
}

export function buildEnrollmentPaymentPrompt(): string {
  return [
    '¿Cómo prefieres pagar?',
    '1. Efectivo en caja',
    '2. Transferencia (con captura o comprobante)',
    'Responde 1 o 2.',
  ].join('\n')
}

export function buildEnrollmentBankPrompt(): string {
  const list = getEnrollmentBanks()
    .map((bank, index) => `${index + 1}. ${bank.name}`)
    .join('\n')
  return `¿Con qué banco quieres hacer la transferencia?\n${list}\nResponde 1 o 2.`.trim()
}

export function buildEnrollmentBankDataMessage(bank: EnrollmentBank): string {
  const lines = [
    `Datos para transferir al ${bank.name}:`,
    `• Titular: ${bank.holder}`,
    `• RUC: ${bank.taxId}`,
    `• ${bank.accountType}: ${bank.accountNumber}`,
    `• Correo: ${bank.email}`,
    '',
    'Cuando hagas la transferencia, envíame por aquí la captura o comprobante.',
  ]
  if (isAhoritaBankName(bank.name)) {
    lines.push('', '💳 O paga con Ahorita (Banco de Loja):', ENROLLMENT_AHORITA_PAYMENT_URL)
  }
  return lines.join('\n')
}

export function buildEnrollmentCapturePrompt(): string {
  return 'Cuando tengas la captura o comprobante de la transferencia, envíamelo por aquí (imagen o documento) para continuar.'
}

export function matchEnrollmentBank(
  raw: string,
  branchNameOrCode?: string | null
): EnrollmentBank | null {
  const normalized = normalizeEnrollmentText(raw)
  if (!normalized) return null
  const banks = getEnrollmentBanks(branchNameOrCode)
  if (/^\d{1,2}$/.test(normalized)) return banks[Number(normalized) - 1] ?? null
  const matches = banks.filter((bank) => {
    const name = normalizeEnrollmentText(bank.name)
    return name.includes(normalized) || normalized.includes(name) || normalized.includes(bank.id)
  })
  return matches.length === 1 ? matches[0] : null
}

function firstPendingEnrollmentStep(draft: {
  branchId: string | null
  branchName: string | null
  planId: string | null
  planName: string | null
  planPrice: string | null
  planDurationDays: number | null
  nombres: string | null
  apellidos: string | null
}): EnrollmentStep {
  if (!draft.branchId || !draft.branchName) return 'SEDE'
  if (!draft.planId || !draft.planName || !draft.planPrice || !draft.planDurationDays) return 'PLAN'
  if (!draft.nombres) return 'NOMBRES'
  if (!draft.apellidos) return 'APELLIDOS'
  return 'CEDULA'
}

function promptForEnrollmentStep(
  step: EnrollmentStep,
  catalog: OfficialCatalog,
  branch: OfficialBranchCatalog | null
): string {
  if (step === 'SEDE') return buildEnrollmentSedePrompt(catalog)
  if (step === 'PLAN') return branch ? buildEnrollmentPlanPrompt(branch) : buildEnrollmentSedePrompt(catalog)
  if (step === 'NOMBRES') return buildEnrollmentNamesPrompt()
  if (step === 'APELLIDOS') return buildEnrollmentSurnamesPrompt()
  if (step === 'CEDULA') return buildEnrollmentCedulaPrompt()
  if (step === 'PAREJA_NOMBRES') return buildPartnerNamesPrompt()
  if (step === 'PAREJA_APELLIDOS') return buildPartnerSurnamesPrompt()
  if (step === 'PAREJA_CEDULA') return buildPartnerCedulaPrompt()
  return buildEnrollmentPaymentPrompt()
}

/**
 * Arranca la pre-inscripción con los datos que el cliente ya haya dicho en el historial
 * (la IA los pasa como argumentos). Nunca recibe cédula: esa solo se captura en servidor.
 */
export function buildEnrollmentStart(input: {
  catalog: OfficialCatalog
  sede?: string | null
  plan?: string | null
  nombres?: string | null
  apellidos?: string | null
}): EnrollmentStartResult {
  const { catalog } = input
  const branch = input.sede ? resolveEnrollmentBranch(catalog, input.sede) : null
  const nombres = input.nombres ? normalizeEnrollmentPersonName(input.nombres) : null
  const apellidos = input.apellidos ? normalizeEnrollmentPersonName(input.apellidos) : null
  const plan = branch && input.plan ? matchEnrollmentPlan(branch, input.plan) : null

  if (branch && plan && isInPersonOnlyPlan(plan.name)) {
    return {
      kind: 'blocked',
      reply: buildInPersonOnlyPlanReply(plan, branch.name),
      handoffReason: `inscripción solo en caja: ${plan.name}`,
      handoffSummary: buildInPersonOnlyPlanSummary(plan, branch.name),
    }
  }
  if (branch && branch.plans.length === 0) {
    return {
      kind: 'no_plans',
      reply: `No hay planes activos cargados para ${branch.name}. Consulta en recepción.`,
    }
  }

  const start: EnrollmentStartInfo = {
    step: 'SEDE',
    branchId: branch?.id ?? null,
    branchName: branch?.name ?? null,
    planId: plan?.id ?? null,
    planName: plan?.name ?? null,
    planPrice: plan?.price ?? null,
    planDurationDays: plan?.durationDays ?? null,
    nombres,
    apellidos,
  }
  start.step = firstPendingEnrollmentStep(start)
  const invalidSede = Boolean(input.sede) && !branch
  const baseReply = promptForEnrollmentStep(start.step, catalog, branch)
  const reply =
    start.step === 'SEDE' && invalidSede ? `No encontré esa sede.\n${baseReply}` : baseReply
  return { kind: 'start', reply, start }
}

/** Resumen del borrador para la IA (sin dígitos de cédula) y evitar re-preguntar datos ya capturados. */
export function describeEnrollmentDraft(draft: EnrollmentDraftState): string {
  const partnerParts = [draft.partnerNombres, draft.partnerApellidos].filter(Boolean).join(' ')
  const hasPartnerProgress = Boolean(partnerParts || draft.partnerCedula)
  return [
    `sede: ${draft.branchName ?? 'pendiente'}`,
    `plan: ${draft.planName ?? 'pendiente'}`,
    `nombres: ${draft.nombres ?? 'pendiente'}`,
    `apellidos: ${draft.apellidos ?? 'pendiente'}`,
    `cédula: ${draft.cedula ? 'recibida' : 'pendiente'}`,
    ...(hasPartnerProgress
      ? [
          `segunda persona: ${partnerParts || 'pendiente'}`,
          `cédula segunda persona: ${draft.partnerCedula ? 'recibida' : 'pendiente'}`,
        ]
      : []),
    ...(draft.paymentMethod ? [`pago: ${enrollmentPaymentLabel(draft.paymentMethod)}`] : []),
  ].join('; ')
}

export function resolveEnrollmentBranch(catalog: OfficialCatalog, raw: string): OfficialBranchCatalog | null {
  const normalized = normalizeEnrollmentText(raw)
  if (!normalized) return null
  if (/^\d{1,2}$/.test(normalized)) {
    const index = Number(normalized)
    return catalog.branches[index - 1] ?? null
  }
  const padded = ` ${normalized} `
  const matches = catalog.branches.filter((branch) => {
    const name = normalizeEnrollmentText(branch.name)
    const code = normalizeEnrollmentText(branch.code)
    return (
      normalized === name ||
      normalized === code ||
      (!!name && padded.includes(` ${name} `)) ||
      (!!code && padded.includes(` ${code} `))
    )
  })
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) return null
  if (normalized.includes('jaguares')) {
    const utpl = catalog.branches.find(
      (branch) =>
        normalizeEnrollmentText(branch.name) === 'utpl' || normalizeEnrollmentText(branch.code) === 'utpl'
    )
    if (utpl) return utpl
  }
  return resolveBranchByAlias(catalog.branches, raw)
}

export function matchEnrollmentPlan(branch: OfficialBranchCatalog, raw: string): OfficialPlan | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const numberMatch = trimmed.match(/^(?:opcion\s*|el\s*|la\s*)?(\d{1,2})(?:\s*[.)-]?)?$/i)
  if (numberMatch) {
    return branch.plans[Number(numberMatch[1]) - 1] ?? null
  }
  const normalized = normalizeEnrollmentText(trimmed)
  if (!normalized) return null
  for (const [word, position] of Object.entries(ORDINALS)) {
    if (normalized === word || normalized === `el ${word}` || normalized === `la ${word}` || normalized === `el plan ${word}`) {
      return branch.plans[position - 1] ?? null
    }
  }
  const nameMatches = branch.plans.filter((plan) => {
    const planName = normalizeEnrollmentText(plan.name)
    return planName === normalized || planName.includes(normalized) || normalized.includes(planName)
  })
  if (nameMatches.length === 1) return nameMatches[0]
  if (nameMatches.length > 1) return null
  // Apodos de universidad: "el plan de la técnica/Marista" -> Plan UTPL; "el de la Nacional/Nasa" -> Plan UNL.
  const wantsUtplPlan = /\b(utpl|tecnica|marista|maristas)\b/.test(normalized)
  const wantsUnlPlan = /\b(unl|nasa|nacional)\b/.test(normalized)
  if (wantsUtplPlan !== wantsUnlPlan) {
    const studentMatches = branch.plans.filter((plan) =>
      wantsUtplPlan ? /\butpl\b/.test(normalizeEnrollmentText(plan.name)) : /\bunl\b/.test(normalizeEnrollmentText(plan.name))
    )
    if (studentMatches.length === 1) return studentMatches[0]
  }
  const amountMatch = normalized.match(/^(?:de\s+|el de\s+)?(\d+(?:[.,]\d{1,2})?)\s*(?:dolares|usd)?$/)
  if (amountMatch) {
    const amount = Number(amountMatch[1].replace(',', '.')).toFixed(2)
    const priceMatches = branch.plans.filter((plan) => plan.price === amount)
    if (priceMatches.length === 1) return priceMatches[0]
  }
  return null
}

/** Nombres o apellidos: entre 2 y 4 palabras, solo letras y espacios. */
export function normalizeEnrollmentPersonName(raw: string): string | null {
  const collapsed = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!collapsed || collapsed.length > 120) return null
  if (!/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .-]+$/.test(collapsed)) return null
  const words = collapsed.split(' ').filter(Boolean)
  if (words.length < 2 || words.length > 4) return null
  if (hasNonNameWord(words)) return null
  if (['el', 'la', 'los', 'las', 'mi', 'mis', 'su', 'sus'].includes(normalizeEnrollmentText(words[0]))) {
    return null
  }
  return collapsed
}

/**
 * Interpreta un nombre completo enviado en un solo mensaje:
 * "Juan Carlos Pérez Gómez", "Juan Carlos, Pérez Gómez" o "me llamo Juan Carlos Pérez Gómez".
 * Devuelve null si no corresponde exactamente a 2 nombres + 2 apellidos.
 */
export function parseFullEnrollmentName(raw: string): { nombres: string; apellidos: string } | null {
  let text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  text = text
    .replace(
      /^(?:hola[, ]+)?(?:me llamo|mi nombre es|mis nombres son|mis datos son|soy|ya te dije|te dije|es)\s+/i,
      ''
    )
    .trim()
  if (!text || text.length > 120) return null
  const separated = text.match(/^([^,;]+)[,;]\s*(.+)$/)
  if (separated) {
    const nombres = normalizeEnrollmentPersonName(separated[1].trim())
    const apellidos = normalizeEnrollmentPersonName(separated[2].trim())
    if (nombres && apellidos && nombres.split(' ').length === 2 && apellidos.split(' ').length === 2) {
      return { nombres, apellidos }
    }
    return null
  }
  if (!/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .-]+$/.test(text)) return null
  const words = text.split(' ').filter(Boolean)
  if (words.length !== 4) return null
  if (hasNonNameWord(words)) return null
  if (['el', 'la', 'los', 'las', 'mi', 'mis', 'su', 'sus'].includes(normalizeEnrollmentText(words[0]))) {
    return null
  }
  const nombres = normalizeEnrollmentPersonName(words.slice(0, 2).join(' '))
  const apellidos = normalizeEnrollmentPersonName(words.slice(2).join(' '))
  return nombres && apellidos ? { nombres, apellidos } : null
}

export function parseEnrollmentFlowPayment(raw: unknown): EnrollmentPaymentMethod | null {
  const normalized = normalizeEnrollmentText(typeof raw === 'string' ? raw : '')
  if (!normalized) return null
  if (normalized === 'cash' || normalized.includes('efectivo') || normalized.includes('caja')) return 'CASH'
  if (normalized.startsWith('transfer') || normalized.includes('transferencia')) return 'TRANSFER'
  return null
}

export function parseEnrollmentPayment(raw: string): EnrollmentPaymentMethod | null {
  const normalized = normalizeEnrollmentText(raw)
  if (!normalized) return null
  if (normalized === '1' || normalized.includes('efectivo') || normalized.includes('caja')) return 'CASH'
  if (
    normalized === '2' ||
    normalized.includes('transfer') ||
    normalized.includes('deposito') ||
    normalized.includes('comprobante') ||
    normalized.includes('captura') ||
    normalized.includes('online')
  ) {
    return 'TRANSFER'
  }
  return null
}

function looksLikeHelpOrQuestion(raw: string): boolean {
  const trimmed = String(raw ?? '').trim()
  if (/[?¿]/.test(trimmed)) return true
  const normalized = normalizeEnrollmentText(trimmed)
  if (!normalized) return false
  const padded = ` ${normalized} `
  const phrases = [
    'no entiendo',
    'no entendi',
    'no comprendo',
    'no se',
    'que es',
    'que significa',
    'como',
    'cuando',
    'donde',
    'cuanto',
    'cuanta',
    'cuantos',
    'cual',
    'por que',
    'ayuda',
    'explicame',
    'me explicas',
    'puedes explicar',
    'como funciona',
    'que pasa si',
    'tengo una duda',
    'duda',
    'espera',
    'un momento',
    'ahora no',
  ]
  return phrases.some((phrase) => padded.includes(` ${phrase} `))
}

function looksLikeNameAttempt(raw: string): boolean {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed || !/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .-]+$/.test(trimmed)) return false
  const words = trimmed.split(/\s+/).filter(Boolean)
  return words.length >= 1 && words.length <= 6
}

export function isEnrollmentCancel(raw: string): boolean {
  const normalized = normalizeEnrollmentText(raw)
  return [
    'cancelar',
    'cancela',
    'cancelar inscripcion',
    'cancelar la inscripcion',
    'cancela la inscripcion',
    'salir',
    'ya no quiero',
    'ya no quiero inscribirme',
    'mejor no',
    'detener',
    'olvidalo',
  ].includes(normalized)
}

function buildInPersonOnlyPlanReply(plan: OfficialPlan, branchName: string): string {
  return `El ${plan.name} solo se inscribe en caja en ${branchName}, presentando los documentos que acrediten que eres estudiante (verificación en recepción). Te derivamos con recepción para ayudarte.`
}

function buildInPersonOnlyPlanSummary(plan: OfficialPlan, branchName: string): string {
  return `El cliente intentó pre-inscribirse con ${plan.name} en ${branchName}; ese plan solo se inscribe en caja con verificación de estudiante. Derivado a recepción.`
}

export function buildEnrollmentFinalReply(input: {
  branchName: string
  planName: string
  planPrice: string
  nombres: string
  apellidos: string
  partnerNombres?: string | null
  partnerApellidos?: string | null
  paymentMethod: EnrollmentPaymentMethod
}): string {
  const paymentInstruction =
    input.paymentMethod === 'TRANSFER'
      ? 'Recepción validará tu comprobante de transferencia.'
      : 'El pago en efectivo lo realizas en caja al llegar; te esperamos en recepción.'
  const peopleLines = [`• Nombre: ${input.nombres} ${input.apellidos}`]
  if (input.partnerNombres || input.partnerApellidos) {
    peopleLines.push(
      `• Persona 2: ${[input.partnerNombres, input.partnerApellidos].filter(Boolean).join(' ')}`
    )
  }
  return [
    '¡Listo! Registramos tu solicitud de pre-inscripción:',
    `• Sede: ${input.branchName}`,
    `• Plan: ${input.planName} — USD ${input.planPrice}`,
    ...peopleLines,
    `• Pago: ${enrollmentPaymentLabel(input.paymentMethod)}`,
    '',
    paymentInstruction,
    'Recepción te contactará por este WhatsApp para confirmar el pago y activar tu plan.',
    'Si es tu primera vez en el gimnasio, al ingresar te tomarán tus datos en la entrada y registrarán tu rostro para el control de acceso (reconocimiento facial).',
  ].join('\n')
}

export function buildTransferCaptureReply(): string {
  return '¡Muchas gracias! Recibimos tu comprobante de transferencia. Te derivamos con recepción para validar tu pago y activar tu plan.'
}

export function buildEnrollmentHandoffSummary(
  input: {
    branchName: string
    planName: string
    planPrice: string
    nombres: string
    apellidos: string
    cedula: string
    partnerNombres?: string | null
    partnerApellidos?: string | null
    partnerCedula?: string | null
    paymentMethod: EnrollmentPaymentMethod
    bankName?: string | null
  },
  options: { captureReceived?: boolean } = {}
): string {
  const peopleLines = [`• ${input.nombres} ${input.apellidos} — Cédula: ${input.cedula}`]
  if (input.partnerNombres || input.partnerApellidos) {
    peopleLines.push(
      `• Persona 2: ${[input.partnerNombres, input.partnerApellidos].filter(Boolean).join(' ')}` +
        (input.partnerCedula ? ` — Cédula: ${input.partnerCedula}` : '')
    )
  }
  const paymentLine =
    input.paymentMethod === 'TRANSFER' && input.bankName
      ? `• Pago: ${enrollmentPaymentLabel(input.paymentMethod)} · Banco: ${input.bankName}`
      : `• Pago: ${enrollmentPaymentLabel(input.paymentMethod)}`
  return [
    options.captureReceived
      ? 'Pre-inscripción registrada desde el bot (el cliente envió captura/comprobante de transferencia):'
      : 'Pre-inscripción registrada desde el bot:',
    ...peopleLines,
    `• Sede: ${input.branchName}`,
    `• Plan: ${input.planName} (USD ${input.planPrice})`,
    paymentLine,
  ].join('\n')
}

export type EnrollmentCustomerSyncInput = {
  tenantId: string
  phone: string
  nombres: string
  apellidos: string
  cedula: string
}

export async function processEnrollmentMessage(input: {
  db: Pick<ChatbotDb, 'chatbotEnrollmentDraft' | 'chatbotEnrollmentRequest'>
  tenantId: string
  instanceName: string
  conversationKey: string
  phone: string
  draft: EnrollmentDraftState
  message: string
  catalog: OfficialCatalog
  /** Devuelve true si la cédula ya pertenece a otro Customer de la misma empresa. */
  isCedulaTakenByOther?: (cedula: string) => Promise<boolean>
  /** Crea/actualiza el Customer compartido con Club para que quede reconocido en ambos sistemas. */
  syncCustomer?: (data: EnrollmentCustomerSyncInput) => Promise<{ ok: boolean }>
}): Promise<ProcessEnrollmentResult> {
  const { db, tenantId, instanceName, conversationKey, phone, draft, message, catalog } = input
  const historyLabel = ENROLLMENT_HISTORY_LABEL
  const draftWhere = { tenantId_conversationKey: { tenantId, conversationKey } }
  const saveDraft = (data: Record<string, unknown>) =>
    db.chatbotEnrollmentDraft.update({ where: draftWhere, data })
  const deleteDraft = () =>
    db.chatbotEnrollmentDraft.deleteMany({ where: { tenantId, conversationKey } })
  const branchForPrompt = () => catalog.branches.find((item) => item.id === draft.branchId) ?? null
  const stepAfterPrimaryCedula = (): EnrollmentStep =>
    isCouplePlanName(draft.planName) ? 'PAREJA_NOMBRES' : 'PAGO'
  const duplicateCedulaHandoff = async (
    cedula: string,
    secondPerson = false
  ): Promise<ProcessEnrollmentResult | null> => {
    if (!input.isCedulaTakenByOther || !(await input.isCedulaTakenByOther(cedula))) return null
    await deleteDraft()
    if (secondPerson) {
      return {
        kind: 'handoff',
        reply: 'La cédula de la segunda persona ya está registrada con otro número en el gimnasio. Te derivamos con recepción para ayudarte.',
        historyLabel,
        handoffReason: 'cédula de segunda persona ya registrada con otro número',
        handoffSummary:
          'El cliente intentó pre-inscribirse con un plan de pareja y la cédula de la segunda persona ya está registrada con otro número en el gimnasio. Derivado a recepción.',
        incidentReason: 'preinscripcion_cedula_duplicada',
      }
    }
    return {
      kind: 'handoff',
      reply: 'Esa cédula ya está registrada con otro número en el gimnasio. Te derivamos con recepción para ayudarte.',
      historyLabel,
      handoffReason: 'cédula ya registrada con otro número',
      handoffSummary:
        'El cliente intentó pre-inscribirse con una cédula que ya está registrada con otro número en el gimnasio. Derivado a recepción.',
      incidentReason: 'preinscripcion_cedula_duplicada',
    }
  }

  if (draft.step === 'SEDE') {
    const branch = resolveEnrollmentBranch(catalog, message)
    if (!branch) {
      return {
        kind: 'help',
        step: 'SEDE',
        prompt: buildEnrollmentSedePrompt(catalog),
        historyLabel,
      }
    }
    await saveDraft({
      step: 'PLAN' satisfies EnrollmentStep,
      branchId: branch.id,
      branchName: branch.name,
      planId: null,
      planName: null,
      planPrice: null,
      planDurationDays: null,
    })
    return { kind: 'continue', reply: buildEnrollmentPlanPrompt(branch), historyLabel }
  }

  if (draft.step === 'PLAN') {
    const branch = catalog.branches.find((item) => item.id === draft.branchId)
    if (!branch) {
      await saveDraft({ step: 'SEDE' satisfies EnrollmentStep, branchId: null, branchName: null })
      return { kind: 'continue', reply: buildEnrollmentSedePrompt(catalog), historyLabel }
    }
    const plan = matchEnrollmentPlan(branch, message)
    if (!plan) {
      return {
        kind: 'help',
        step: 'PLAN',
        prompt: buildEnrollmentPlanPrompt(branch),
        historyLabel,
      }
    }
    if (isInPersonOnlyPlan(plan.name)) {
      await deleteDraft()
      return {
        kind: 'handoff',
        reply: buildInPersonOnlyPlanReply(plan, branch.name),
        historyLabel,
        handoffReason: `inscripción solo en caja: ${plan.name}`,
        handoffSummary: buildInPersonOnlyPlanSummary(plan, branch.name),
        incidentReason: 'preinscripcion_plan_caja',
      }
    }
    const nextStep: EnrollmentStep = draft.nombres
      ? draft.apellidos
        ? 'CEDULA'
        : 'APELLIDOS'
      : 'NOMBRES'
    await saveDraft({
      step: nextStep,
      planId: plan.id,
      planName: plan.name,
      planPrice: plan.price,
      planDurationDays: plan.durationDays,
    })
    return { kind: 'continue', reply: promptForEnrollmentStep(nextStep, catalog, branch), historyLabel }
  }

  if (draft.step === 'NOMBRES') {
    const identity = parseEnrollmentIdentityFromMessage(message)
    if (!identity.cedula && identity.tokens.length < 4 && looksLikeHelpOrQuestion(message)) {
      return {
        kind: 'help',
        step: 'NOMBRES',
        prompt: buildEnrollmentNamesPrompt(),
        historyLabel,
      }
    }
    const fullName = parseFullEnrollmentName(message)
    let nombres = draft.nombres
    let apellidos = draft.apellidos
    const cedula = identity.cedula
    if (!nombres) {
      if (identity.nombres && identity.apellidos) {
        nombres = identity.nombres
        apellidos = apellidos ?? identity.apellidos
      } else if (fullName) {
        nombres = fullName.nombres
        apellidos = apellidos ?? fullName.apellidos
      } else {
        const single = normalizeEnrollmentPersonName(message)
        if (single) nombres = single
      }
    }
    if (!nombres) {
      if (!looksLikeNameAttempt(message)) {
        return {
          kind: 'help',
          step: 'NOMBRES',
          prompt: buildEnrollmentNamesPrompt(),
          historyLabel,
        }
      }
      return {
        kind: 'continue',
        reply: 'Necesito tus 2 nombres completos (solo letras). Por ejemplo: Juan Carlos.',
        historyLabel,
      }
    }
    if (cedula) {
      const duplicate = await duplicateCedulaHandoff(cedula)
      if (duplicate) return duplicate
    }
    let nextStep: EnrollmentStep
    if (!apellidos) nextStep = 'APELLIDOS'
    else if (!cedula) nextStep = 'CEDULA'
    else nextStep = stepAfterPrimaryCedula()
    await saveDraft({
      step: nextStep,
      nombres,
      ...(apellidos ? { apellidos } : {}),
      ...(cedula ? { cedula } : {}),
    })
    return {
      kind: 'continue',
      reply: promptForEnrollmentStep(nextStep, catalog, branchForPrompt()),
      historyLabel,
    }
  }

  if (draft.step === 'APELLIDOS') {
    const identity = parseEnrollmentIdentityFromMessage(message)
    if (!identity.cedula && identity.tokens.length < 4 && looksLikeHelpOrQuestion(message)) {
      return {
        kind: 'help',
        step: 'APELLIDOS',
        prompt: buildEnrollmentSurnamesPrompt(),
        historyLabel,
      }
    }
    const fullName = parseFullEnrollmentName(message)
    let nombres = draft.nombres
    let apellidos = draft.apellidos
    const cedula = identity.cedula
    if (fullName) {
      if (!nombres) nombres = fullName.nombres
      apellidos = apellidos ?? fullName.apellidos
    } else {
      const fromTokens =
        identity.tokens.length >= 2 && identity.tokens.length <= 4
          ? normalizeEnrollmentPersonName(identity.tokens.join(' '))
          : null
      const single = fromTokens ?? normalizeEnrollmentPersonName(message)
      if (single) apellidos = apellidos ?? single
    }
    if (!apellidos) {
      if (!looksLikeNameAttempt(message)) {
        return {
          kind: 'help',
          step: 'APELLIDOS',
          prompt: buildEnrollmentSurnamesPrompt(),
          historyLabel,
        }
      }
      return {
        kind: 'continue',
        reply: 'Necesito tus 2 apellidos completos (solo letras). Por ejemplo: Pérez Gómez.',
        historyLabel,
      }
    }
    if (cedula) {
      const duplicate = await duplicateCedulaHandoff(cedula)
      if (duplicate) return duplicate
    }
    const nextStep: EnrollmentStep = cedula ? stepAfterPrimaryCedula() : 'CEDULA'
    await saveDraft({
      step: nextStep,
      ...(nombres ? { nombres } : {}),
      apellidos,
      ...(cedula ? { cedula } : {}),
    })
    return {
      kind: 'continue',
      reply: promptForEnrollmentStep(nextStep, catalog, branchForPrompt()),
      historyLabel,
    }
  }


  if (draft.step === 'CEDULA') {
    const cedula = extractEcuadorianCedula(message)
    // Si el mensaje trae un número de 5+ dígitos se trata como intento de cédula
    // y NUNCA se envía a la IA (aunque el formato sea inválido).
    if (cedula) {
      const duplicate = await duplicateCedulaHandoff(cedula)
      if (duplicate) return duplicate
      const nextStep = stepAfterPrimaryCedula()
      await saveDraft({ step: nextStep, cedula })
      return {
        kind: 'continue',
        reply: promptForEnrollmentStep(nextStep, catalog, branchForPrompt()),
        historyLabel,
      }
    }
    const rawDigits = normalizeCedula(message)
    if (rawDigits.length >= 5) {
      return {
        kind: 'continue',
        reply: 'La cédula no es válida. Escribe los 10 dígitos de tu cédula ecuatoriana (solo números).',
        historyLabel,
      }
    }
    // Duda o comentario que no es un intento de cédula: la IA responde y re-afirma el paso.
    return {
      kind: 'help',
      step: 'CEDULA',
      prompt: buildEnrollmentCedulaPrompt(),
      historyLabel,
    }
  }

  if (draft.step === 'PAREJA_NOMBRES') {
    const identity = parseEnrollmentIdentityFromMessage(message)
    if (!identity.cedula && identity.tokens.length < 4 && looksLikeHelpOrQuestion(message)) {
      return {
        kind: 'help',
        step: 'PAREJA_NOMBRES',
        prompt: buildPartnerNamesPrompt(),
        historyLabel,
      }
    }
    const fullPartnerName = parseFullEnrollmentName(message)
    let partnerNombres = draft.partnerNombres ?? null
    let partnerApellidos = draft.partnerApellidos ?? null
    const partnerCedula = identity.cedula
    if (!partnerNombres) {
      if (identity.nombres && identity.apellidos) {
        partnerNombres = identity.nombres
        partnerApellidos = partnerApellidos ?? identity.apellidos
      } else if (fullPartnerName) {
        partnerNombres = fullPartnerName.nombres
        partnerApellidos = partnerApellidos ?? fullPartnerName.apellidos
      } else {
        const single = normalizeEnrollmentPersonName(message)
        if (single) partnerNombres = single
      }
    }
    if (!partnerNombres) {
      if (!looksLikeNameAttempt(message)) {
        return {
          kind: 'help',
          step: 'PAREJA_NOMBRES',
          prompt: buildPartnerNamesPrompt(),
          historyLabel,
        }
      }
      return {
        kind: 'continue',
        reply: 'Necesito los 2 nombres completos de la segunda persona (solo letras). Por ejemplo: María Fernanda.',
        historyLabel,
      }
    }
    if (partnerCedula) {
      if (draft.cedula && partnerCedula === draft.cedula) {
        return {
          kind: 'continue',
          reply: 'La cédula de la segunda persona no puede ser la misma que la primera. Escribe la cédula de la segunda persona.',
          historyLabel,
        }
      }
      const duplicate = await duplicateCedulaHandoff(partnerCedula, true)
      if (duplicate) return duplicate
    }
    let nextStep: EnrollmentStep
    if (!partnerApellidos) nextStep = 'PAREJA_APELLIDOS'
    else if (!partnerCedula) nextStep = 'PAREJA_CEDULA'
    else nextStep = 'PAGO'
    await saveDraft({
      step: nextStep,
      partnerNombres,
      ...(partnerApellidos ? { partnerApellidos } : {}),
      ...(partnerCedula ? { partnerCedula } : {}),
    })
    return {
      kind: 'continue',
      reply: promptForEnrollmentStep(nextStep, catalog, branchForPrompt()),
      historyLabel,
    }
  }

  if (draft.step === 'PAREJA_APELLIDOS') {
    const identity = parseEnrollmentIdentityFromMessage(message)
    if (!identity.cedula && identity.tokens.length < 4 && looksLikeHelpOrQuestion(message)) {
      return {
        kind: 'help',
        step: 'PAREJA_APELLIDOS',
        prompt: buildPartnerSurnamesPrompt(),
        historyLabel,
      }
    }
    const fullPartnerName = parseFullEnrollmentName(message)
    let partnerNombres = draft.partnerNombres ?? null
    let partnerApellidos = draft.partnerApellidos ?? null
    const partnerCedula = identity.cedula
    if (fullPartnerName) {
      if (!partnerNombres) partnerNombres = fullPartnerName.nombres
      partnerApellidos = partnerApellidos ?? fullPartnerName.apellidos
    } else {
      const fromTokens =
        identity.tokens.length >= 2 && identity.tokens.length <= 4
          ? normalizeEnrollmentPersonName(identity.tokens.join(' '))
          : null
      const single = fromTokens ?? normalizeEnrollmentPersonName(message)
      if (single) partnerApellidos = partnerApellidos ?? single
    }
    if (!partnerApellidos) {
      if (!looksLikeNameAttempt(message)) {
        return {
          kind: 'help',
          step: 'PAREJA_APELLIDOS',
          prompt: buildPartnerSurnamesPrompt(),
          historyLabel,
        }
      }
      return {
        kind: 'continue',
        reply: 'Necesito los 2 apellidos completos de la segunda persona (solo letras). Por ejemplo: López Torres.',
        historyLabel,
      }
    }
    if (partnerCedula) {
      if (draft.cedula && partnerCedula === draft.cedula) {
        return {
          kind: 'continue',
          reply: 'La cédula de la segunda persona no puede ser la misma que la primera. Escribe la cédula de la segunda persona.',
          historyLabel,
        }
      }
      const duplicate = await duplicateCedulaHandoff(partnerCedula, true)
      if (duplicate) return duplicate
    }
    const nextStep: EnrollmentStep = partnerCedula ? 'PAGO' : 'PAREJA_CEDULA'
    await saveDraft({
      step: nextStep,
      ...(partnerNombres ? { partnerNombres } : {}),
      partnerApellidos,
      ...(partnerCedula ? { partnerCedula } : {}),
    })
    return {
      kind: 'continue',
      reply: promptForEnrollmentStep(nextStep, catalog, branchForPrompt()),
      historyLabel,
    }
  }

  if (draft.step === 'PAREJA_CEDULA') {
    const partnerCedula = extractEcuadorianCedula(message)
    if (partnerCedula) {
      if (draft.cedula && partnerCedula === draft.cedula) {
        return {
          kind: 'continue',
          reply: 'La cédula de la segunda persona no puede ser la misma que la primera. Escribe la cédula de la segunda persona.',
          historyLabel,
        }
      }
      const duplicate = await duplicateCedulaHandoff(partnerCedula, true)
      if (duplicate) return duplicate
      await saveDraft({ step: 'PAGO' satisfies EnrollmentStep, partnerCedula })
      return { kind: 'continue', reply: buildEnrollmentPaymentPrompt(), historyLabel }
    }
    if (normalizeCedula(message).length >= 5) {
      return {
        kind: 'continue',
        reply: 'La cédula de la segunda persona no es válida. Escribe los 10 dígitos de su cédula ecuatoriana (solo números).',
        historyLabel,
      }
    }
    return {
      kind: 'help',
      step: 'PAREJA_CEDULA',
      prompt: buildPartnerCedulaPrompt(),
      historyLabel,
    }
  }

  const completeEnrollment = async (
    paymentMethod: EnrollmentPaymentMethod
  ): Promise<ProcessEnrollmentResult> => {
    const couple = isCouplePlanName(draft.planName)
    if (
      !draft.branchId ||
      !draft.branchName ||
      !draft.planId ||
      !draft.planName ||
      !draft.planPrice ||
      !draft.planDurationDays ||
      !draft.nombres ||
      !draft.apellidos ||
      !draft.cedula ||
      (couple && (!draft.partnerNombres || !draft.partnerApellidos || !draft.partnerCedula))
    ) {
      await deleteDraft()
      return {
        kind: 'continue',
        reply: 'Ocurrió un problema con tu solicitud. Escribe "quiero inscribirme" para empezar de nuevo.',
        historyLabel,
      }
    }
    const request = {
      tenantId,
      instanceName,
      conversationKey,
      phone,
      branchId: draft.branchId,
      branchName: draft.branchName,
      planId: draft.planId,
      planName: draft.planName,
      planPrice: draft.planPrice,
      planDurationDays: draft.planDurationDays,
      nombres: draft.nombres,
      apellidos: draft.apellidos,
      cedula: draft.cedula,
      ...(couple
        ? {
            partnerNombres: draft.partnerNombres,
            partnerApellidos: draft.partnerApellidos,
            partnerCedula: draft.partnerCedula,
          }
        : {}),
      paymentMethod,
      bankName: paymentMethod === 'TRANSFER' ? draft.bankName ?? null : null,
    }
    if (input.syncCustomer) {
      let synced = false
      try {
        synced = (await input.syncCustomer({
          tenantId,
          phone,
          nombres: draft.nombres,
          apellidos: draft.apellidos,
          cedula: draft.cedula,
        })).ok
      } catch {
        synced = false
      }
      if (!synced) {
        await deleteDraft()
        return {
          kind: 'handoff',
          reply:
            'No pude guardar tus datos en este momento. Te derivamos con recepción para completar tu inscripción.',
          historyLabel,
          handoffReason: 'no se pudo sincronizar el cliente con recepción',
          handoffSummary:
            'No se pudo crear/actualizar el cliente desde la pre-inscripción del bot. Revisar en recepción.',
          incidentReason: 'preinscripcion_sync_cliente_fallida',
        }
      }
    }
    await db.chatbotEnrollmentRequest.create({ data: request, select: { id: true } })
    await deleteDraft()
    if (paymentMethod === 'TRANSFER') {
      return {
        kind: 'handoff',
        reply: buildTransferCaptureReply(),
        historyLabel,
        handoffReason: 'transferencia con comprobante recibido; recepción valida el pago',
        handoffSummary: buildEnrollmentHandoffSummary(request, { captureReceived: true }),
        incidentReason: 'preinscripcion_registrada',
      }
    }
    return {
      kind: 'registered',
      reply: buildEnrollmentFinalReply(request),
      historyLabel,
      handoffReason: 'pre-inscripción registrada; recepción confirma el pago en caja y la activación',
      handoffSummary: buildEnrollmentHandoffSummary(request),
      incidentReason: 'preinscripcion_registrada',
    }
  }

  if (draft.step === 'PAGO') {
    const paymentMethod = parseEnrollmentPayment(message)
    if (!paymentMethod) {
      return {
        kind: 'help',
        step: 'PAGO',
        prompt: buildEnrollmentPaymentPrompt(),
        historyLabel,
      }
    }
    if (paymentMethod === 'TRANSFER') {
      await saveDraft({ step: 'BANCO' satisfies EnrollmentStep, paymentMethod: 'TRANSFER' })
      return { kind: 'continue', reply: buildEnrollmentBankPrompt(), historyLabel }
    }
    return completeEnrollment('CASH')
  }

  if (draft.step === 'BANCO') {
    const branch = catalog.branches.find((item) => item.id === draft.branchId)
    const bank = matchEnrollmentBank(message, branch ? `${branch.name} ${branch.code}` : draft.branchName)
    if (!bank) {
      return {
        kind: 'help',
        step: 'BANCO',
        prompt: buildEnrollmentBankPrompt(),
        historyLabel,
      }
    }
    await saveDraft({ step: 'CAPTURA' satisfies EnrollmentStep, bankName: bank.name })
    return { kind: 'continue', reply: buildEnrollmentBankDataMessage(bank), historyLabel }
  }

  if (draft.step === 'CAPTURA') {
    if (message.trim() === ENROLLMENT_CAPTURE_MARKER) {
      return completeEnrollment('TRANSFER')
    }
    if (looksLikeHelpOrQuestion(message)) {
      return {
        kind: 'help',
        step: 'CAPTURA',
        prompt: buildEnrollmentCapturePrompt(),
        historyLabel,
      }
    }
    return { kind: 'continue', reply: buildEnrollmentCapturePrompt(), historyLabel }
  }

  await deleteDraft()
  return {
    kind: 'continue',
    reply: 'No pude continuar con la pre-inscripción. Escribe "quiero inscribirme" para empezar de nuevo.',
    historyLabel,
  }
}

/**
 * Procesa la respuesta del formulario nativo (WhatsApp Flow) de pre-inscripción.
 * Valida todo en servidor (sede, plan oficial, nombres, cédula, pareja, pago y banco),
 * guarda el borrador y reutiliza el mismo cierre/sincronización que el flujo de texto.
 */
export async function processEnrollmentFlowResponse(input: {
  db: Pick<ChatbotDb, 'chatbotEnrollmentDraft' | 'chatbotEnrollmentRequest'>
  tenantId: string
  instanceName: string
  conversationKey: string
  phone: string
  data: Record<string, unknown>
  catalog: OfficialCatalog
  isCedulaTakenByOther?: (cedula: string) => Promise<boolean>
  syncCustomer?: (data: EnrollmentCustomerSyncInput) => Promise<{ ok: boolean }>
}): Promise<ProcessEnrollmentResult> {
  const { db, tenantId, conversationKey, data, catalog } = input
  const historyLabel = ENROLLMENT_HISTORY_LABEL
  const draftWhere = { tenantId_conversationKey: { tenantId, conversationKey } }
  const deleteDraft = () => db.chatbotEnrollmentDraft.deleteMany({ where: { tenantId, conversationKey } })
  const invalid = (detail: string): ProcessEnrollmentResult => ({
    kind: 'invalid',
    reply: `No pude guardar tu pre-inscripción: ${detail} Corrige el dato en el formulario o escríbeme para ayudarte.`,
    historyLabel,
  })
  const text = (key: string): string => {
    const value = data[key]
    return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
  }

  const branch =
    catalog.branches.find((item) => item.id === text('sede')) ??
    resolveEnrollmentBranch(catalog, text('sede'))
  if (!branch) return invalid('la sede no es válida.')

  const planRaw = text('plan')
  const plan =
    branch.plans.find((item) => item.id === planRaw) ??
    branch.plans.find((item) => normalizeEnrollmentText(item.name) === normalizeEnrollmentText(planRaw)) ??
    null
  if (!plan) return invalid(`el plan elegido no corresponde a la sede ${branch.name}.`)

  if (isInPersonOnlyPlan(plan.name)) {
    await deleteDraft()
    return {
      kind: 'handoff',
      reply: buildInPersonOnlyPlanReply(plan, branch.name),
      historyLabel,
      handoffReason: `inscripción solo en caja: ${plan.name}`,
      handoffSummary: buildInPersonOnlyPlanSummary(plan, branch.name),
      incidentReason: 'preinscripcion_plan_caja',
    }
  }

  const nombres = normalizeEnrollmentPersonName(text('nombres'))
  if (!nombres) return invalid('escribe tus 2 nombres completos (solo letras).')
  const apellidos = normalizeEnrollmentPersonName(text('apellidos'))
  if (!apellidos) return invalid('escribe tus 2 apellidos completos (solo letras).')

  const cedula = extractEcuadorianCedula(text('cedula')) ?? normalizeCedula(text('cedula'))
  if (!isValidEcuadorianCedula(cedula)) {
    return invalid('la cédula debe ser una cédula ecuatoriana válida de 10 dígitos (o RUC con 001).')
  }
  if (input.isCedulaTakenByOther && (await input.isCedulaTakenByOther(cedula))) {
    await deleteDraft()
    return {
      kind: 'handoff',
      reply: 'Esa cédula ya está registrada con otro número en el gimnasio. Te derivamos con recepción para ayudarte.',
      historyLabel,
      handoffReason: 'cédula ya registrada con otro número',
      handoffSummary:
        'El cliente intentó pre-inscribirse con una cédula que ya está registrada con otro número en el gimnasio. Derivado a recepción.',
      incidentReason: 'preinscripcion_cedula_duplicada',
    }
  }

  const couple = isCouplePlanName(plan.name)
  let partnerNombres: string | null = null
  let partnerApellidos: string | null = null
  let partnerCedula: string | null = null
  if (couple) {
    partnerNombres = normalizeEnrollmentPersonName(text('partner_nombres'))
    if (!partnerNombres) return invalid('falta el nombre de la segunda persona del plan de pareja (2 nombres).')
    partnerApellidos = normalizeEnrollmentPersonName(text('partner_apellidos'))
    if (!partnerApellidos) return invalid('faltan los apellidos de la segunda persona del plan de pareja (2 apellidos).')
    partnerCedula =
      extractEcuadorianCedula(text('partner_cedula')) ?? normalizeCedula(text('partner_cedula'))
    if (!isValidEcuadorianCedula(partnerCedula)) {
      return invalid(
        'la cédula de la segunda persona no es una cédula ecuatoriana válida de 10 dígitos (o RUC con 001).'
      )
    }
    if (partnerCedula === cedula) {
      return invalid('la cédula de la segunda persona no puede ser la misma que la primera.')
    }
    if (input.isCedulaTakenByOther && (await input.isCedulaTakenByOther(partnerCedula))) {
      await deleteDraft()
      return {
        kind: 'handoff',
        reply: 'La cédula de la segunda persona ya está registrada con otro número en el gimnasio. Te derivamos con recepción para ayudarte.',
        historyLabel,
        handoffReason: 'cédula de segunda persona ya registrada con otro número',
        handoffSummary:
          'El cliente intentó pre-inscribirse con un plan de pareja y la cédula de la segunda persona ya está registrada con otro número en el gimnasio. Derivado a recepción.',
        incidentReason: 'preinscripcion_cedula_duplicada',
      }
    }
  }

  const paymentMethod = parseEnrollmentFlowPayment(data.pago)
  if (!paymentMethod) return invalid('elige la forma de pago (efectivo en caja o transferencia).')

  let bank: EnrollmentBank | null = null
  if (paymentMethod === 'TRANSFER') {
    bank = matchEnrollmentBank(text('banco'), `${branch.name} ${branch.code}`)
    if (!bank) return invalid('elige el banco para la transferencia (Banco de Loja o Banco de Pichincha).')
  }

  const draftData = {
    branchId: branch.id,
    branchName: branch.name,
    planId: plan.id,
    planName: plan.name,
    planPrice: plan.price,
    planDurationDays: plan.durationDays,
    nombres,
    apellidos,
    cedula,
    ...(couple ? { partnerNombres, partnerApellidos, partnerCedula } : {}),
    paymentMethod: paymentMethod === 'TRANSFER' ? 'TRANSFER' : null,
    bankName: bank?.name ?? null,
  }

  if (paymentMethod === 'TRANSFER') {
    const nextDraft: EnrollmentDraftState = { step: 'CAPTURA', ...draftData }
    await db.chatbotEnrollmentDraft.upsert({
      where: draftWhere,
      create: {
        tenantId,
        instanceName: input.instanceName,
        conversationKey,
        ...nextDraft,
      },
      update: nextDraft,
    })
    return {
      kind: 'continue',
      reply: buildEnrollmentBankDataMessage(bank!),
      historyLabel,
      bankName: bank?.name ?? null,
    }
  }

  // Efectivo: se guarda el borrador completo y se reutiliza el cierre normal del flujo (crea Customer + solicitud).
  const cashDraft: EnrollmentDraftState = { step: 'PAGO', ...draftData }
  await db.chatbotEnrollmentDraft.upsert({
    where: draftWhere,
    create: {
      tenantId,
      instanceName: input.instanceName,
      conversationKey,
      ...cashDraft,
    },
    update: cashDraft,
  })
  return processEnrollmentMessage({
    db,
    tenantId,
    instanceName: input.instanceName,
    conversationKey,
    phone: input.phone,
    draft: cashDraft,
    message: '1',
    catalog,
    isCedulaTakenByOther: input.isCedulaTakenByOther,
    syncCustomer: input.syncCustomer,
  })
}
