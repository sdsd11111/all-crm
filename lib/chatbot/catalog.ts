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
  /** Enlace oficial de Google Maps de la sede (si está configurado en Branch.mapUrl). */
  mapUrl?: string | null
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
  mapUrl: string
  plans: OfficialPlan[]
}

function buildBranchMapUrl(name: string, address: string | null): string {
  const base = address?.trim() || name.trim()
  const query = /\bloja\b/i.test(base) ? base : `${base}, Loja, Ecuador`
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
}

export type OfficialCatalog = {
  currency: string
  branches: OfficialBranchCatalog[]
}

/** Apodos locales de las universidades de Loja usados para referirse a una sede. */
const UTPL_ALIASES = ['utpl', 'jaguares', 'tecnica', 'marista', 'maristas', 'universidad tecnica particular de loja']
const UNL_ALIASES = ['unl', 'nasa', 'nacional', 'universidad nacional de loja']

function normalizeAliasText(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function mentionsAlias(normalized: string, aliases: string[]): boolean {
  const padded = ` ${normalized} `
  return aliases.some((alias) => padded.includes(` ${alias} `))
}

/**
 * Resuelve apodos locales de universidades/sedes: "la técnica", "la Marista" o
 * "Universidad Técnica Particular de Loja" -> sede UTPL/Jaguares; "la Nacional",
 * "la Nasa" o "Universidad Nacional de Loja" -> sede Sur (frente a la UNL).
 * Devuelve null si no hay apodo o si el texto menciona ambas universidades.
 */
export function resolveBranchByAlias(
  branches: OfficialBranchCatalog[],
  raw: string
): OfficialBranchCatalog | null {
  const normalized = normalizeAliasText(raw)
  if (!normalized) return null
  const mentionsUtpl = mentionsAlias(normalized, UTPL_ALIASES)
  const mentionsUnl = mentionsAlias(normalized, UNL_ALIASES)
  if (mentionsUtpl === mentionsUnl) return null
  if (mentionsUtpl) {
    return (
      branches.find((branch) =>
        /\b(utpl|jaguares)\b/.test(normalizeAliasText(`${branch.name} ${branch.code}`))
      ) ?? null
    )
  }
  return (
    branches.find((branch) => {
      const label = normalizeAliasText(`${branch.name} ${branch.code}`)
      if (/\bsur\b/.test(label)) return true
      const address = normalizeAliasText(branch.address ?? '')
      return /\b(unl|universidad nacional de loja)\b/.test(address)
    }) ?? null
  )
}

const GENERIC_BRANCH_TERMS = ['sede', 'sedes', 'gimnasio', 'titanus', 'club', 'plan', 'planes', 'la', 'las', 'el', 'los', 'de', 'del']

/**
 * Detecta la sede mencionada en un texto libre (nombre, código o apodo local).
 * Si se mencionan varias, devuelve la última mencionada.
 */
export function detectBranchInText(
  branches: OfficialBranchCatalog[],
  raw: string
): OfficialBranchCatalog | null {
  const normalized = normalizeAliasText(raw)
  if (!normalized) return null
  const padded = ` ${normalized} `

  const fullMatches = branches.filter((branch) => {
    const name = normalizeAliasText(branch.name)
    const code = normalizeAliasText(branch.code)
    return (!!name && padded.includes(` ${name} `)) || (!!code && padded.includes(` ${code} `))
  })
  if (fullMatches.length === 1) return fullMatches[0]
  if (fullMatches.length > 1) {
    const ranked = fullMatches
      .map((branch) => {
        const name = normalizeAliasText(branch.name)
        const code = normalizeAliasText(branch.code)
        return {
          branch,
          pos: Math.max(
            name ? padded.lastIndexOf(` ${name} `) : -1,
            code ? padded.lastIndexOf(` ${code} `) : -1
          ),
        }
      })
      .sort((a, b) => b.pos - a.pos)
    return ranked[0]?.branch ?? null
  }

  const aliasBranch = resolveBranchByAlias(branches, raw)
  if (aliasBranch) return aliasBranch

  const partialMatches = branches.filter((branch) => {
    const terms = [normalizeAliasText(branch.name), normalizeAliasText(branch.code)]
      .flatMap((term) => term.split(' '))
      .filter((term) => term.length >= 4 && !GENERIC_BRANCH_TERMS.includes(term))
    return terms.some((term) => padded.includes(` ${term} `))
  })
  return partialMatches.length === 1 ? partialMatches[0] : null
}

/** Nombre visible de la sede para avisos internos (con distinción de matriz). */
export function formatBranchLabel(branch: { name: string; isMain?: boolean } | null | undefined): string {
  if (!branch?.name?.trim()) return 'Centro (Matriz)'
  const name = branch.name.trim()
  return branch.isMain && !/matriz/i.test(name) ? `${name} (Matriz)` : name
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
        mapUrl:
          branch.mapUrl?.trim() ||
          buildBranchMapUrl(branch.name, branch.address?.trim() || null),
        plans: branchPlans,
      }
    }),
  }
}
