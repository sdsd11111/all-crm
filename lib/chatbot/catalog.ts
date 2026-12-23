export type MembershipPlanSource = {
  id: string
  name: string
  price: unknown
  durationDays: number
  isActive: boolean
  branchId: string | null
}

export type BranchSource = {
  id: string
  name: string
  code: string
  isMain: boolean
  isActive: boolean
  address?: string | null
  phone?: string | null
  latitude?: unknown
  longitude?: unknown
}

export type OfficialPlan = {
  id: string
  name: string
  price: string
  durationDays: number
}

export type OfficialBranchCatalog = {
  id: string
  name: string
  code: string
  isMain: boolean
  address: string | null
  phone: string | null
  latitude: number | null
  longitude: number | null
  plans: OfficialPlan[]
}

export type OfficialCatalog = {
  currency: string
  branches: OfficialBranchCatalog[]
}

export function formatOfficialPrice(value: unknown): string {
  const numeric = Number(String(value))
  if (!Number.isFinite(numeric) || numeric < 0) {
    throw new Error('Precio oficial inválido')
  }
  return numeric.toFixed(2)
}

export function planAppliesToBranch(planBranchId: string | null, branchId: string): boolean {
  if (!planBranchId || !planBranchId.trim()) return true
  return planBranchId
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .includes(branchId)
}

/**
 * Construye la vista de solo lectura de planes oficiales.
 * No crea planes, no modifica reglas de negocio y no calcula precios con cashback.
 */
export function buildOfficialCatalog(
  plans: MembershipPlanSource[],
  branches: BranchSource[],
  currency = 'USD'
): OfficialCatalog {
  const activeBranches = branches.filter((branch) => branch.isActive)

  return {
    currency,
    branches: activeBranches.map((branch) => {
      const branchPlans = plans
        .filter((plan) => plan.isActive && planAppliesToBranch(plan.branchId, branch.id))
        .map((plan) => {
          if (!Number.isInteger(plan.durationDays) || plan.durationDays <= 0) {
            throw new Error(`Duración inválida en plan oficial ${plan.id}`)
          }
          return {
            id: plan.id,
            name: plan.name.trim(),
            price: formatOfficialPrice(plan.price),
            durationDays: plan.durationDays,
          }
        })
        .sort((a, b) => Number(a.price) - Number(b.price) || a.name.localeCompare(b.name))

      const latitude = branch.latitude === null || branch.latitude === undefined ? NaN : Number(branch.latitude)
      const longitude = branch.longitude === null || branch.longitude === undefined ? NaN : Number(branch.longitude)
      return {
        id: branch.id,
        name: branch.name,
        code: branch.code,
        isMain: branch.isMain,
        address: branch.address?.trim() || null,
        phone: branch.phone?.trim() || null,
        latitude: Number.isFinite(latitude) ? latitude : null,
        longitude: Number.isFinite(longitude) ? longitude : null,
        plans: branchPlans,
      }
    }),
  }
}
