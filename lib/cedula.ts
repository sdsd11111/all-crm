export function normalizeCedula(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '')
}

/**
 * Validación básica de cédula ecuatoriana: exactamente 10 dígitos.
 * (No se exige dígito verificador para evitar rechazar casos reales atípicos;
 * se normaliza quitando espacios/guiones.)
 */
export function isValidCedula(value: unknown): boolean {
  return /^\d{10}$/.test(normalizeCedula(value))
}

/**
 * Validación de cédula ecuatoriana para la pre-inscripción del chatbot:
 * 10 dígitos, provincia 01-24 (o 30), tercer dígito 0-5 y dígito verificador módulo 10.
 */
export function isValidEcuadorianCedula(value: unknown): boolean {
  const digits = normalizeCedula(value)
  if (!/^\d{10}$/.test(digits)) return false
  if (/^(\d)\1{9}$/.test(digits)) return false
  const province = Number(digits.slice(0, 2))
  if (!((province >= 1 && province <= 24) || province === 30)) return false
  if (Number(digits[2]) > 5) return false
  const coefficients = [2, 1, 2, 1, 2, 1, 2, 1, 2]
  let sum = 0
  for (let index = 0; index < 9; index += 1) {
    const product = Number(digits[index]) * coefficients[index]
    sum += product > 9 ? product - 9 : product
  }
  const checkDigit = (10 - (sum % 10)) % 10
  return checkDigit === Number(digits[9])
}
