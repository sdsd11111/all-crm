export type GeneralFaqItem = {
  pregunta: string
  respuesta: string
}

/**
 * Información general aprobada por empresa.
 * No contiene precios, horarios oficiales, métodos de pago ni políticas sin validar.
 */
export type GeneralInfo = {
  descripcion?: string
  servicios?: string[]
  instalaciones?: string[]
  beneficios?: string[]
  faq?: GeneralFaqItem[]
  notas?: string[]
}

export type GeneralInfoValidation =
  | { ok: true; value: GeneralInfo }
  | { ok: false; errors: string[] }

const ALLOWED_KEYS = ['descripcion', 'servicios', 'instalaciones', 'beneficios', 'faq', 'notas']
const MAX_TEXT = 600
const MAX_LIST = 25
const MAX_FAQ = 30

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validateStringList(
  value: unknown,
  label: string,
  errors: string[],
  maxItems = MAX_LIST
): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > maxItems) {
    errors.push(`${label}: se requiere una lista de máximo ${maxItems} elementos`)
    return undefined
  }
  const items: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim() || item.trim().length > MAX_TEXT) {
      errors.push(`${label}: cada elemento debe ser texto de hasta ${MAX_TEXT} caracteres`)
      continue
    }
    items.push(item.trim())
  }
  return items
}

export function validateGeneralInfo(input: unknown): GeneralInfoValidation {
  if (!isPlainObject(input)) return { ok: false, errors: ['Información general inválida'] }
  const errors: string[] = []
  if (!Object.keys(input).every((key) => ALLOWED_KEYS.includes(key))) {
    errors.push('Información general: contiene campos no permitidos')
  }

  let descripcion: string | undefined
  if (input.descripcion !== undefined) {
    if (typeof input.descripcion !== 'string' || input.descripcion.trim().length > 1200) {
      errors.push('Información general: descripción inválida')
    } else if (input.descripcion.trim()) {
      descripcion = input.descripcion.trim()
    }
  }

  const servicios = validateStringList(input.servicios, 'Servicios', errors)
  const instalaciones = validateStringList(input.instalaciones, 'Instalaciones', errors)
  const beneficios = validateStringList(input.beneficios, 'Beneficios', errors)
  const notas = validateStringList(input.notas, 'Notas', errors)

  let faq: GeneralFaqItem[] | undefined
  if (input.faq !== undefined) {
    if (!Array.isArray(input.faq) || input.faq.length > MAX_FAQ) {
      errors.push(`FAQ: se requiere una lista de máximo ${MAX_FAQ} preguntas`)
    } else {
      faq = []
      for (const item of input.faq) {
        if (
          !isPlainObject(item) ||
          !Object.keys(item).every((key) => ['pregunta', 'respuesta'].includes(key)) ||
          typeof item.pregunta !== 'string' ||
          typeof item.respuesta !== 'string' ||
          !item.pregunta.trim() ||
          !item.respuesta.trim() ||
          item.pregunta.trim().length > 300 ||
          item.respuesta.trim().length > MAX_TEXT
        ) {
          errors.push('FAQ: cada pregunta requiere pregunta y respuesta válidas')
          continue
        }
        faq.push({ pregunta: item.pregunta.trim(), respuesta: item.respuesta.trim() })
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      ...(descripcion ? { descripcion } : {}),
      ...(servicios ? { servicios } : {}),
      ...(instalaciones ? { instalaciones } : {}),
      ...(beneficios ? { beneficios } : {}),
      ...(faq ? { faq } : {}),
      ...(notas ? { notas } : {}),
    },
  }
}

export function formatGeneralInfo(info: GeneralInfo): string {
  const lines: string[] = []
  if (info.descripcion) lines.push(info.descripcion)
  if (info.servicios?.length) lines.push(`Servicios:\n${info.servicios.map((item) => `• ${item}`).join('\n')}`)
  if (info.instalaciones?.length) {
    lines.push(`Instalaciones:\n${info.instalaciones.map((item) => `• ${item}`).join('\n')}`)
  }
  if (info.beneficios?.length) lines.push(`Beneficios:\n${info.beneficios.map((item) => `• ${item}`).join('\n')}`)
  if (info.faq?.length) {
    lines.push(`Preguntas frecuentes:\n${info.faq.map((item) => `• ${item.pregunta}: ${item.respuesta}`).join('\n')}`)
  }
  if (info.notas?.length) lines.push(`Notas:\n${info.notas.map((item) => `• ${item}`).join('\n')}`)
  return lines.join('\n\n')
}
