const SENSITIVE_KEY_PATTERN =
  /(password|passwd|pass|hash|token|secret|api[_-]?key|authorization|cookie|session|card|cvv|iban|ssn|cedula|c[eé]dula)/i

const MAX_STRING_LENGTH = 200
const MAX_ARRAY_ITEMS = 20
const MAX_OBJECT_KEYS = 30
const MAX_DEPTH = 3

/**
 * Limpia metadata de auditoria: elimina/oculta claves sensibles y acota
 * profundidad, tamaño y cadenas para no guardar contenido sensible.
 */
export function sanitizeAuditMetadata(input: unknown): Record<string, unknown> | null {
  if (input === null || input === undefined) return null
  if (typeof input !== 'object' || Array.isArray(input)) return null

  const result = sanitizeObject(input as Record<string, unknown>, 0)
  return result && Object.keys(result).length > 0 ? result : null
}

function sanitizeObject(obj: Record<string, unknown>, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const keys = Object.keys(obj).slice(0, MAX_OBJECT_KEYS)

  for (const key of keys) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]'
      continue
    }
    const value = sanitizeValue(obj[key], depth + 1)
    if (value !== undefined) out[key] = value
  }
  return out
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value ?? null
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}...` : value
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (value instanceof Date) return value.toISOString()

  if (depth >= MAX_DEPTH) return '[TRUNCATED]'

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => sanitizeValue(item, depth + 1))
      .filter((item) => item !== undefined)
  }

  if (typeof value === 'object') {
    const sanitized = sanitizeObject(value as Record<string, unknown>, depth)
    return Object.keys(sanitized).length > 0 ? sanitized : undefined
  }

  return undefined
}
