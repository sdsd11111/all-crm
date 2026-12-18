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
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Agrupa registros de personal que se repiten por sede (mismo nombre normalizado)
 * para mostrar una sola persona y conocer todas sus sedes.
 */
export function groupStaffOptions(staff: StaffOptionSource[]): GroupedStaffOption[] {
  const grouped = new Map<string, GroupedStaffOption>()

  for (const item of staff) {
    const key = normalizeStaffName(item.name)
    if (!key) continue

    if (!grouped.has(key)) {
      grouped.set(key, {
        key,
        name: item.name.trim(),
        staffIds: [],
        branchIds: [],
        branches: [],
        roles: [],
        hasUser: false,
      })
    }

    const group = grouped.get(key)!
    if (!group.staffIds.includes(item.id)) group.staffIds.push(item.id)
    if (item.branchId && !group.branchIds.includes(item.branchId)) group.branchIds.push(item.branchId)
    if (item.branchName && !group.branches.includes(item.branchName)) group.branches.push(item.branchName)
    if (item.role && !group.roles.includes(item.role)) group.roles.push(item.role)
    if (item.username) group.hasUser = true
  }

  return Array.from(grouped.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'))
}
