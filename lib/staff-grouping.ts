export type StaffOptionSource = {
  id: string
  name: string
  role: string
  username: string | null
  branchId: string | null
  branchName: string | null
}

export type GroupedStaffOption = {
  key: string
  name: string
  staffIds: string[]
  branchIds: string[]
  branches: string[]
  roles: string[]
  hasUser: boolean
}

export function normalizeStaffName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function nameTokens(value: string): string[] {
  const normalized = normalizeStaffName(value)
  return normalized ? normalized.split(' ').filter(Boolean) : []
}

/**
 * Considera la misma persona cuando el nombre normalizado coincide o cuando
 * uno es la continuación del otro (p. ej. "David Alfonso Montaleza" y
 * "David Alfonso Montaleza Quizphe"), siempre que compartan al menos 2 palabras.
 */
function isSamePerson(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return false
  if (a.join(' ') === b.join(' ')) return true

  const shorter = a.length <= b.length ? a : b
  const longer = a.length <= b.length ? b : a
  if (shorter.length < 2) return false
  if (longer.length - shorter.length > 3) return false

  for (let i = 0; i < shorter.length; i++) {
    if (shorter[i] !== longer[i]) return false
  }
  return true
}

type WorkingGroup = GroupedStaffOption & { tokens: string[] }

/**
 * Agrupa registros de personal que se repiten por sede (mismo nombre o
 * variación con apellido extra) para mostrar una sola persona con todas sus sedes.
 */
export function groupStaffOptions(staff: StaffOptionSource[]): GroupedStaffOption[] {
  const groups: WorkingGroup[] = []

  for (const item of staff) {
    const tokens = nameTokens(item.name)
    if (tokens.length === 0) continue

    let group = groups.find((existing) => isSamePerson(existing.tokens, tokens))
    if (!group) {
      group = {
        key: tokens.join(' '),
        name: item.name.trim(),
        tokens,
        staffIds: [],
        branchIds: [],
        branches: [],
        roles: [],
        hasUser: false,
      }
      groups.push(group)
    } else if (tokens.length > group.tokens.length) {
      // Mostrar la variante más completa del nombre.
      group.name = item.name.trim()
      group.tokens = tokens
    }

    if (!group.staffIds.includes(item.id)) group.staffIds.push(item.id)
    if (item.branchId && !group.branchIds.includes(item.branchId)) group.branchIds.push(item.branchId)
    if (item.branchName && !group.branches.includes(item.branchName)) group.branches.push(item.branchName)
    if (item.role && !group.roles.includes(item.role)) group.roles.push(item.role)
    if (item.username) group.hasUser = true
  }

  return groups
    .map(({ tokens: _tokens, ...group }) => group)
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
}
