export type IngressRoute = 'club' | 'bot' | 'privacy' | 'human' | 'media' | 'audio'

export type ClubStateSnapshot = {
  hasCustomer: boolean
  pendingName: boolean
  pendingCedula: boolean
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
const CLUB_INFO_BUTTON_PATTERN = /^club_info:(?:membresia|pases)$/i

const COMMERCIAL_PATTERN = /\b(precio|precios|plan|planes|cuanto cuesta|cuanto vale|costo|tarifa|mensualidad|mensual|trimestral|semestral|anual|inscrip\w*|preinscrip\w*|matricul\w*|horario|horarios|abren|cierran|promo|promocion|promociones|descuento|descuentos|pase diario|sede|sedes)\b/i
// Solo se usa para no confundir una frase de servicio/privacidad con un nombre de socio en Club.
const NON_NAME_PATTERN = /\b(hablar con|persona|humano|humana|asesor|recepcion|reclamo|queja|privacidad|proteccion de datos|datos personales|mis datos|retir\w*|elimin\w*|borr\w*|borrar\w*|foto|fotos|imagen|publicidad|consentimiento|dejar de recibir|no mas)\b/i

export const BALANCE_COMMANDS = [
  '/saldo', 'saldo', 'mi saldo', 'cuanto tengo', 'cuanto tengo en mi wallet',
  'billetera', 'mi billetera', 'wallet', 'monedero', 'puntos', 'cashback',
  'mensualidad', 'mi mensualidad', 'vencimiento', 'cuando vence', 'mi cuota', 'cuota',
  'pases', 'mis pases', 'pase amigo', 'cupones',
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
  if (
    isCommercialQuery(trimmed) ||
    NON_NAME_PATTERN.test(normalized) ||
    isBalanceQuery(trimmed)
  ) {
    return false
  }
  if (['hola', 'buenas', 'buenos dias', 'buenas tardes', 'buenas noches', 'si', 'no', 'ok', 'okay'].includes(normalized)) return false
  return true
}

export function classifyIncomingMessage(input: IngressClassificationInput): IngressRoute {
  const rawText = input.text
  const state = input.clubState

  if (isResetCommand(rawText)) return 'bot'

  // Modo de control de la conversación (estado persistido, no clasificación por palabras).
  if (state.privacyHold) return 'privacy'
  if (state.controlledByHuman) return 'human'

  if (input.hasMedia) {
    const hasPendingClubState =
      state.pendingName ||
      state.pendingCedula ||
      state.pendingBranch ||
      state.pendingCoach ||
      state.pendingStars ||
      state.pendingComment ||
      state.pendingPlan
    if (input.isAudio && input.audioEnabled && !hasPendingClubState) return 'audio'
    return 'media'
  }

  if (isStrictQrCommand(rawText) || CLUB_INFO_BUTTON_PATTERN.test(rawText.trim())) return 'club'

  // El resto del lenguaje natural (incluidas privacidad y atención humana) lo interpreta la IA con tools.

  // Estados conversacionales de Club: solo se respeta la entrada esperada.
  if (state.pendingCedula) {
    if (isCommercialQuery(rawText)) return 'bot'
    return 'club'
  }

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
