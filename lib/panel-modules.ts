import { isGymAdmin, normalizeGymRole } from './permissions'

export const PANEL_MODULES = [
  { key: 'dashboard', label: 'Recepción & Caja', path: '/club/dashboard' },
  { key: 'evaluaciones', label: 'Podio Coaches', path: '/club/evaluaciones' },
  { key: 'billetera', label: 'Billetera & Canjes', path: '/club/billetera' },
] as const

export type PanelModuleKey = (typeof PANEL_MODULES)[number]['key']

export const ALL_PANEL_MODULES: PanelModuleKey[] = PANEL_MODULES.map((m) => m.key)

export function isPanelModuleKey(value: unknown): value is PanelModuleKey {
  return typeof value === 'string' && ALL_PANEL_MODULES.includes(value as PanelModuleKey)
}

export function parsePanelModules(raw: string | null | undefined): PanelModuleKey[] {
  if (!raw) return [...ALL_PANEL_MODULES]
  const parsed = raw
    .split(',')
    .map((value) => value.trim())
    .filter(isPanelModuleKey)
  const unique = Array.from(new Set(parsed))
  return unique.length > 0 ? unique : [...ALL_PANEL_MODULES]
}

export function serializePanelModules(modules: PanelModuleKey[]): string {
  return Array.from(new Set(modules)).join(',')
}

export function normalizePanelModules(input: unknown): PanelModuleKey[] | null {
  if (!Array.isArray(input) || input.length === 0) return null
  const result: PanelModuleKey[] = []
  for (const item of input) {
    if (!isPanelModuleKey(item)) return null
    if (!result.includes(item)) result.push(item)
  }
  return result
}

export function hasPanelModule(
  role: string | null | undefined,
  modules: string[] | null | undefined,
  key: PanelModuleKey
): boolean {
  if (isGymAdmin(role)) return true
  if (normalizeGymRole(role) !== 'MANAGER') return false
  const allowed = modules && modules.length > 0 ? modules : ALL_PANEL_MODULES
  return allowed.includes(key)
}

export function hasAnyPanelModule(
  role: string | null | undefined,
  modules: string[] | null | undefined,
  keys: PanelModuleKey[]
): boolean {
  if (isGymAdmin(role)) return true
  if (normalizeGymRole(role) !== 'MANAGER') return false
  return keys.some((key) => hasPanelModule(role, modules, key))
}

export function moduleForClubPath(pathname: string): PanelModuleKey | null {
  const match = PANEL_MODULES.find(
    (item) => pathname === item.path || pathname.startsWith(`${item.path}/`)
  )
  return match ? match.key : null
}

export function canAccessClubPathByModules(
  role: string | null | undefined,
  modules: string[] | null | undefined,
  pathname: string
): boolean {
  if (isGymAdmin(role)) return true
  if (normalizeGymRole(role) !== 'MANAGER') return false
  const moduleKey = moduleForClubPath(pathname)
  if (!moduleKey) return true
  return hasPanelModule(role, modules, moduleKey)
}

export function firstAllowedClubPath(
  role: string | null | undefined,
  modules: string[] | null | undefined
): string {
  if (isGymAdmin(role)) return '/club/dashboard'
  const allowed = modules && modules.length > 0 ? modules : ALL_PANEL_MODULES
  const match = PANEL_MODULES.find((item) => allowed.includes(item.key))
  return match?.path || '/club/dashboard'
}
