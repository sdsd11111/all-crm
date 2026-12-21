/**
 * Detecta los planes de pareja (o de dos personas) por su nombre oficial en MembershipPlan.
 * Incluye "Plan de pareja", "Plan pareja", "Plan de Parejas" y "Plan Amigos 2 personas".
 * Evita depender de mayúsculas o tildes.
 */
export function isCouplePlanName(name: string | null | undefined): boolean {
  if (!name) return false
  const normalized = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  if (/\bparejas?\b/.test(normalized)) return true
  return /\bamigos?\b/.test(normalized) && /\b(2|dos)\s+personas?\b/.test(normalized)
}

/**
 * Reparte el cashback del plan pareja en partes iguales (50/50) a 2 decimales,
 * garantizando que la suma de las partes sea exactamente el total.
 */
export function splitCoupleCashback(total: number): { payer: number; partner: number } {
  const safe = Number.isFinite(total) && total > 0 ? Number(total) : 0
  const payer = parseFloat((safe / 2).toFixed(2))
  const partner = parseFloat((safe - payer).toFixed(2))
  return { payer, partner }
}
