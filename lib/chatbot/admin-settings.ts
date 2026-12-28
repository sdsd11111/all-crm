import { resolveBranchByAlias, type OfficialBranchCatalog, type OfficialCatalog } from './catalog'
import {
  WEEK_DAYS,
  defaultBranchSettings,
  validateChatbotSettings,
  type BranchPromotion,
  type ChatbotSettings,
} from './settings'

export type AdminSettingsMutationResult =
  | { ok: true; settings: ChatbotSettings; summary: string; details: Record<string, unknown> }
  | { ok: false; error: string }

const HOURS_PATTERN = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/
const DATE_PATTERN = /^20\d\d-\d\d-\d\d$/
const DAY_NAMES = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo']

export function normalizeAdminText(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

function isValidRange(value: string): boolean {
  if (!HOURS_PATTERN.test(value)) return false
  const [start, end] = value.split('-')
  return start < end
}

function cloneSettings(settings: ChatbotSettings, catalog: OfficialCatalog): ChatbotSettings {
  const byId = new Map(settings.branches.map((branch) => [branch.branchId, branch]))
  return {
    branches: catalog.branches.map((branch) => {
      const existing = byId.get(branch.id)
      return existing
        ? (JSON.parse(JSON.stringify(existing)) as ChatbotSettings['branches'][number])
        : defaultBranchSettings(branch.id)
    }),
    humanNotifyPhones: [...settings.humanNotifyPhones],
  }
}

function finalizeSettings(
  settings: ChatbotSettings,
  catalog: OfficialCatalog
): AdminSettingsMutationResult | { ok: true; settings: ChatbotSettings } {
  const parsed = validateChatbotSettings(
    settings,
    catalog.branches.map((branch) => branch.id)
  )
  if (!parsed.ok) return { ok: false, error: parsed.errors[0] || 'Configuración inválida' }
  return { ok: true, settings: parsed.value }
}

function resolveTargetBranches(
  catalog: OfficialCatalog,
  sede: string
): { ok: true; branches: OfficialBranchCatalog[] } | { ok: false; error: string } {
  const normalized = normalizeAdminText(sede)
  if (!normalized) {
    return { ok: false, error: `Indica la sede (${catalog.branches.map((branch) => branch.name).join(', ')}) o "todas".` }
  }
  if (/\b(todas|todos|ambas|general|todas las sedes)\b/.test(normalized)) {
    return { ok: true, branches: catalog.branches }
  }
  const padded = ` ${normalized} `
  const direct = catalog.branches.filter((branch) => {
    const name = normalizeAdminText(branch.name)
    const code = normalizeAdminText(branch.code)
    return (
      normalized === name ||
      normalized === code ||
      (!!name && padded.includes(` ${name} `)) ||
      (!!code && padded.includes(` ${code} `))
    )
  })
  if (direct.length === 1) return { ok: true, branches: direct }
  if (direct.length > 1) {
    return { ok: false, error: `Mencionaste más de una sede. Elige una o escribe "todas".` }
  }
  const alias = resolveBranchByAlias(catalog.branches, sede)
  if (alias) return { ok: true, branches: [alias] }
  return {
    ok: false,
    error: `No encontré la sede "${sede}". Sedes disponibles: ${catalog.branches.map((branch) => branch.name).join(', ')}.`,
  }
}

export function parseAdminDays(dias: string[]): { ok: true; days: number[] } | { ok: false; error: string } {
  if (!Array.isArray(dias) || dias.length === 0) {
    return { ok: false, error: 'Indica al menos un día de la semana.' }
  }
  const days: number[] = []
  for (const raw of dias) {
    const normalized = normalizeAdminText(raw)
    if (!normalized) continue
    if (/\b(todos los dias|todos|diario|diariamente)\b/.test(normalized)) {
      for (let index = 0; index < 7; index += 1) days.push(index)
      continue
    }
    const token = normalized.endsWith('s') && normalized !== 'lunes' && normalized !== 'martes' && normalized !== 'miercoles' && normalized !== 'jueves' && normalized !== 'viernes'
      ? normalized.slice(0, -1)
      : normalized
    const index = DAY_NAMES.indexOf(token)
    if (index < 0) return { ok: false, error: `No reconocí el día "${raw}". Usa lunes a domingo.` }
    days.push(index)
  }
  const unique = Array.from(new Set(days)).sort((a, b) => a - b)
  if (unique.length === 0) return { ok: false, error: 'Indica al menos un día de la semana.' }
  return { ok: true, days: unique }
}

export function applyAdminWeeklySchedule(input: {
  settings: ChatbotSettings
  catalog: OfficialCatalog
  sede: string
  dias: string[]
  abierto: boolean
  horario?: string | null
}): AdminSettingsMutationResult {
  const targets = resolveTargetBranches(input.catalog, input.sede)
  if (!targets.ok) return targets
  const days = parseAdminDays(input.dias)
  if (!days.ok) return days
  const range = (input.horario ?? '').trim()
  if (input.abierto && !isValidRange(range)) {
    return { ok: false, error: 'Para horario abierto indica un rango válido HH:MM-HH:MM (ej. 08:00-13:00).' }
  }
  const next = cloneSettings(input.settings, input.catalog)
  const targetIds = new Set(targets.branches.map((branch) => branch.id))
  const dayLabels = days.days.map((day) => WEEK_DAYS[day].toLowerCase())
  for (const branchSettings of next.branches) {
    if (!targetIds.has(branchSettings.branchId)) continue
    for (const day of days.days) {
      branchSettings.hours[day] = input.abierto ? range : ''
    }
  }
  const finalized = finalizeSettings(next, input.catalog)
  if (!finalized.ok) return finalized
  const summary = [
    'Horario semanal actualizado:',
    ...targets.branches.map(
      (branch) =>
        `• ${branch.name}: ${dayLabels.join(', ')} ${input.abierto ? `de ${range.replace('-', ' a ')}` : 'cerrado'}.`
    ),
  ].join('\n')
  return {
    ok: true,
    settings: finalized.settings,
    summary,
    details: {
      sedes: targets.branches.map((branch) => branch.name),
      dias: dayLabels,
      abierto: input.abierto,
      horario: input.abierto ? range : null,
    },
  }
}

export function applyAdminScheduleException(input: {
  settings: ChatbotSettings
  catalog: OfficialCatalog
  sede: string
  fechas: string[]
  cerrado: boolean
  horario?: string | null
  nota?: string | null
}): AdminSettingsMutationResult {
  const targets = resolveTargetBranches(input.catalog, input.sede)
  if (!targets.ok) return targets
  const fechas = Array.from(
    new Set((Array.isArray(input.fechas) ? input.fechas : []).map((date) => String(date).trim()))
  )
  if (fechas.length === 0) return { ok: false, error: 'Indica al menos una fecha (YYYY-MM-DD).' }
  for (const date of fechas) {
    if (!isValidDate(date)) return { ok: false, error: `La fecha "${date}" no es válida (usar YYYY-MM-DD).` }
  }
  const range = (input.horario ?? '').trim()
  if (!input.cerrado && !isValidRange(range)) {
    return { ok: false, error: 'Para horario especial indica un rango válido HH:MM-HH:MM (ej. 08:00-13:00).' }
  }
  const note = (input.nota ?? '').replace(/\s+/g, ' ').trim().slice(0, 100)
  const next = cloneSettings(input.settings, input.catalog)
  const targetIds = new Set(targets.branches.map((branch) => branch.id))
  for (const branchSettings of next.branches) {
    if (!targetIds.has(branchSettings.branchId)) continue
    const dateSet = new Set(fechas)
    const kept = branchSettings.exceptions.filter((exception) => !dateSet.has(exception.date))
    for (const date of fechas) {
      kept.push({
        date,
        closed: input.cerrado,
        hours: input.cerrado ? '' : range,
        note,
      })
    }
    kept.sort((a, b) => a.date.localeCompare(b.date))
    branchSettings.exceptions = kept
  }
  const finalized = finalizeSettings(next, input.catalog)
  if (!finalized.ok) return finalized
  const fechaText = fechas.join(', ')
  const summary = [
    input.cerrado ? 'Cierre registrado:' : 'Horario especial registrado:',
    ...targets.branches.map(
      (branch) =>
        `• ${branch.name}: ${fechaText} ${input.cerrado ? 'cerrado' : `de ${range.replace('-', ' a ')}`}${note ? ` (${note})` : ''}.`
    ),
  ].join('\n')
  return {
    ok: true,
    settings: finalized.settings,
    summary,
    details: {
      sedes: targets.branches.map((branch) => branch.name),
      fechas,
      cerrado: input.cerrado,
      horario: input.cerrado ? null : range,
      nota: note || null,
    },
  }
}

export function applyAdminPromotion(input: {
  settings: ChatbotSettings
  catalog: OfficialCatalog
  accion: 'crear' | 'actualizar' | 'desactivar'
  sede: string
  titulo: string
  descripcion?: string | null
  fechaInicio?: string | null
  fechaFin?: string | null
  activa?: boolean | null
}): AdminSettingsMutationResult {
  const targets = resolveTargetBranches(input.catalog, input.sede)
  if (!targets.ok) return targets
  const title = input.titulo.replace(/\s+/g, ' ').trim()
  if (!title || title.length > 100) return { ok: false, error: 'El título de la promoción debe tener de 1 a 100 caracteres.' }
  const description = (input.descripcion ?? '').replace(/\s+/g, ' ').trim()
  if (description.length > 300) return { ok: false, error: 'La descripción de la promoción no puede superar 300 caracteres.' }
  const startDate = (input.fechaInicio ?? '').trim()
  const endDate = (input.fechaFin ?? '').trim()
  const normalizedTitle = normalizeAdminText(title)
  const next = cloneSettings(input.settings, input.catalog)
  const targetIds = new Set(targets.branches.map((branch) => branch.id))
  const actionLabel =
    input.accion === 'crear' ? 'creada' : input.accion === 'actualizar' ? 'actualizada' : 'desactivada'

  for (const branchSettings of next.branches) {
    if (!targetIds.has(branchSettings.branchId)) continue
    const index = branchSettings.promotions.findIndex(
      (promo) => normalizeAdminText(promo.title) === normalizedTitle
    )
    if (input.accion === 'desactivar') {
      if (index < 0) {
        return { ok: false, error: `No encontré la promoción "${title}" en ${branchSettings.branchId}.` }
      }
      branchSettings.promotions[index] = { ...branchSettings.promotions[index], active: false }
      continue
    }
    if (input.accion === 'actualizar' && index < 0) {
      return { ok: false, error: `No encontré la promoción "${title}" para actualizarla.` }
    }
    const existing = index >= 0 ? branchSettings.promotions[index] : null
    const nextStart = startDate || existing?.startDate || ''
    const nextEnd = endDate || existing?.endDate || ''
    if (!isValidDate(nextStart) || !isValidDate(nextEnd) || nextStart > nextEnd) {
      return { ok: false, error: 'La promoción requiere fecha de inicio y fin válidas (YYYY-MM-DD) con inicio <= fin.' }
    }
    const promo: BranchPromotion = {
      title,
      description: description || existing?.description || '',
      startDate: nextStart,
      endDate: nextEnd,
      active: input.activa === undefined || input.activa === null ? existing?.active ?? true : Boolean(input.activa),
    }
    if (existing) branchSettings.promotions[index] = promo
    else branchSettings.promotions.push(promo)
  }
  const finalized = finalizeSettings(next, input.catalog)
  if (!finalized.ok) return finalized
  const summary = `Promoción ${actionLabel}: "${title}" en ${targets.branches.map((branch) => branch.name).join(', ')}.`
  return {
    ok: true,
    settings: finalized.settings,
    summary,
    details: {
      accion: input.accion,
      sedes: targets.branches.map((branch) => branch.name),
      titulo: title,
    },
  }
}
