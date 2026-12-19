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
