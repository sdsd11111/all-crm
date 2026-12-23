export type GymRole = 'OWNER' | 'MANAGER'

/**
 * Roles del gimnasio:
 * - OWNER = Administrador/dueño del gimnasio (todas las sedes y configuración).
 * - MANAGER = encargado operativo (solo sedes asignadas, sin configuración global).
 * Cualquier otro rol (p. ej. entrenador sin login) no tiene permisos administrativos.
 * `ADMIN` se acepta como alias legado de OWNER.
 */
export function normalizeGymRole(role?: string | null): GymRole | null {
  if (role === 'OWNER' || role === 'ADMIN') return 'OWNER'
  if (role === 'MANAGER') return 'MANAGER'
  return null
}

export function isGymAdmin(role?: string | null): boolean {
  return normalizeGymRole(role) === 'OWNER'
}

export function canManageConfiguration(role?: string | null): boolean {
  return isGymAdmin(role)
}

export function canManageStaff(role?: string | null): boolean {
  return isGymAdmin(role)
}

export function canManagePlans(role?: string | null): boolean {
  return isGymAdmin(role)
}

export function canManageBranches(role?: string | null): boolean {
  return isGymAdmin(role)
}

export function canAccessBotModule(role?: string | null): boolean {
  return isGymAdmin(role)
}

export function canAccessAuditLog(role?: string | null): boolean {
  return isGymAdmin(role)
}

export function canAccessBranch(
  role: string | null | undefined,
  allowedBranchIds: string[] | undefined,
  branchId: string | null | undefined
): boolean {
  const normalized = normalizeGymRole(role)
  if (!normalized || !branchId) return false
  if (normalized === 'OWNER') return true
  return (allowedBranchIds ?? []).includes(branchId)
}

export function filterBranchesForRole<T extends { id: string }>(
  branches: T[],
  role: string | null | undefined,
  allowedBranchIds: string[] | undefined
): T[] {
  const normalized = normalizeGymRole(role)
  if (normalized === 'OWNER') return branches
  if (normalized !== 'MANAGER') return []
  const allowed = new Set(allowedBranchIds ?? [])
  return branches.filter((branch) => allowed.has(branch.id))
}

export function resolveBranchForRole(
  role: string | null | undefined,
  requestedBranchId: string | null | undefined,
  allowedBranchIds: string[] | undefined,
  fallbackBranchId?: string | null
): string | undefined {
  const normalized = normalizeGymRole(role)
  if (!normalized) return undefined
  if (normalized === 'OWNER') return requestedBranchId || fallbackBranchId || undefined
  const allowed = allowedBranchIds ?? []
  if (requestedBranchId && allowed.includes(requestedBranchId)) return requestedBranchId
  return allowed[0]
}

const ADMIN_ONLY_PATHS = [
  '/club/configuracion',
  '/club/configuracion-bot',
  '/club/errores-bot',
  '/club/promociones',
  '/club/notificaciones',
  '/club/usuarios',
  '/club/auditoria',
  '/bot-dashboard',
  '/cargar-clientes',
  '/clientes',
  '/configuracion',
  '/logs',
]

export function isAdminOnlyPath(pathname: string): boolean {
  return ADMIN_ONLY_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))
}

export function canAccessPathByRole(role: string | null | undefined, pathname: string): boolean {
  if (!isAdminOnlyPath(pathname)) return true
  return isGymAdmin(role)
}
