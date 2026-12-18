/**
 * Detecta los planes de pareja por su nombre oficial en MembershipPlan
 * (hoy "Plan de pareja"). Evita depender de mayúsculas o tildes.
 */
export function isCouplePlanName(name: string | null | undefined): boolean {
  if (!name) return false
  const normalized = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  return /\bparejas?\b/.test(normalized)
}
