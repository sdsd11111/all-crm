export type IngressRoute = 'club' | 'bot' | 'privacy' | 'human' | 'media' | 'audio'

export type ClubStateSnapshot = {
  hasCustomer: boolean
  pendingName: boolean
  pendingBranch: boolean
  pendingCoach: boolean
  pendingStars: boolean
  pendingComment: boolean
  pendingPlan: boolean
  controlledByHuman: boolean
  privacyHold: boolean
}

export type IngressClassificationInput = {
  text: string
  hasMedia: boolean
  isAudio?: boolean
  audioEnabled?: boolean
  clubState: ClubStateSnapshot
}

const QR_PATTERN = /^(?:hola[,.]?\s+mi\s+c[oó]digo\s+es\s+)?(MEM-[A-Z0-9-]+|RET-[A-Z0-9-]+|EVAL-[A-Z0-9-]+|MEM|RET|EVAL)$/i

const PRIVACY_PATTERN = /\b(privacidad|proteccion de datos|datos personales|mis datos|retir\w*|elimin\w*|borr\w*|borrar\w*|foto|fotos|imagen|publicidad|consentimiento)\b/i
const PRIVACY_UNSUBSCRIBE_PATTERN = /\b(?:dejar de recibir|no mas)\s+(?:mensajes|ofertas|promociones|publicidad)\b/i
const HUMAN_PATTERN = /\b(hablar con|persona|humano|humana|asesor|recepcion|reclamo|queja)\b/i
const COMMERCIAL_PATTERN = /\b(precio|precios|plan|planes|cuanto cuesta|cuanto vale|costo|tarifa|mensualidad|mensual|trimestral|semestral|anual|inscripcion|matricula|horario|horarios|abren|cierran|promo|promocion|promociones|descuento|descuentos|pase diario|sede|sedes)\b/i

export const BALANCE_COMMANDS = [
  '/saldo', 'saldo', 'mi saldo', 'cuanto tengo', 'cuanto tengo en mi wallet',
  'billetera', 'mi billetera', 'wallet', 'monedero', 'puntos', 'cashback',
  'mensualidad', 'mi mensualidad', 'vencimiento', 'cuando vence', 'mi cuota', 'cuota',
]

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function isResetCommand(rawText: string): boolean {
  // Único comando autorizado para reiniciar/borrar la conversación.
  return normalize(rawText) === '/reset'
}

export function isStrictQrCommand(rawText: string): boolean {
  return rawText.trim().length <= 80 && QR_PATTERN.test(rawText.trim())
}

export function isPrivacyRequest(text: string): boolean {
  const normalized = normalize(text)
  return PRIVACY_PATTERN.test(normalized) || PRIVACY_UNSUBSCRIBE_PATTERN.test(normalized)
}

export function isHumanRequest(text: string): boolean {
  return HUMAN_PATTERN.test(normalize(text))
}

export function isCommercialQuery(text: string): boolean {
  return COMMERCIAL_PATTERN.test(normalize(text))
}

export function isBalanceQuery(rawText: string): boolean {
  return BALANCE_COMMANDS.includes(rawText.trim().toLowerCase())
}

export function looksLikePersonName(rawText: string): boolean {
  const trimmed = rawText.trim()
  if (trimmed.length < 2 || trimmed.length > 80) return false
  if (!/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .-]+$/.test(trimmed)) return false
  const words = trimmed.split(/\s+/).filter(Boolean)
  if (words.length > 6) return false
  const normalized = normalize(trimmed)
  if (isCommercialQuery(trimmed) || isPrivacyRequest(trimmed) || isHumanRequest(trimmed) || isBalanceQuery(trimmed)) return false
  if (['hola', 'buenas', 'buenos dias', 'buenas tardes', 'buenas noches', 'si', 'no', 'ok', 'okay'].includes(normalized)) return false
  return true
}

export function classifyIncomingMessage(input: IngressClassificationInput): IngressRoute {
  const rawText = input.text
  const state = input.clubState

  if (isResetCommand(rawText)) return 'bot'

  // Si una persona tomó el control, el bot no responde automáticamente.
  if (state.controlledByHuman || state.privacyHold) {
    return isPrivacyRequest(rawText) ? 'privacy' : 'human'
  }

  if (input.hasMedia) {
    if (isPrivacyRequest(rawText)) return 'privacy'
    const hasPendingClubState =
      state.pendingName ||
      state.pendingBranch ||
      state.pendingCoach ||
      state.pendingStars ||
      state.pendingComment ||
      state.pendingPlan
    if (input.isAudio && input.audioEnabled && !hasPendingClubState) return 'audio'
    return 'media'
  }

  if (isStrictQrCommand(rawText)) return 'club'
  if (isPrivacyRequest(rawText)) return 'privacy'
  if (isHumanRequest(rawText)) return 'human'

  // Estados conversacionales de Club: solo se respeta la entrada esperada.
  if (state.pendingName) {
    if (looksLikePersonName(rawText)) return 'club'
    if (isCommercialQuery(rawText)) return 'bot'
    return 'human'
  }

  if (state.pendingComment) {
    // Un comentario de evaluación es de Club salvo consulta comercial inequívoca.
    return isCommercialQuery(rawText) ? 'bot' : 'club'
  }

  if (state.pendingBranch || state.pendingCoach || state.pendingStars || state.pendingPlan) {
    if (/^\d+$/.test(rawText.trim())) return 'club'
    if (isCommercialQuery(rawText)) return 'bot'
    return 'human'
  }

  // Consulta de saldo: solo es de Club si el socio ya existe. No crear socios por saldo.
  if (isBalanceQuery(rawText)) {
    return state.hasCustomer ? 'club' : 'human'
  }

  return 'bot'
}
