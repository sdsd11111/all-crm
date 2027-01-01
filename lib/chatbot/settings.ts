export const WEEK_DAYS = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
] as const

export type ScheduleException = {
  date: string
  closed: boolean
  hours: string
  note: string
}

export type BranchPromotion = {
  title: string
  description: string
  startDate: string
  endDate: string
  active: boolean
}

export type ClassSchedule = {
  name: string
  /** Días de la semana: 0=Lunes ... 6=Domingo. */
  days: number[]
  /** Rangos horarios separados por coma, ej. "16:00-17:00, 17:00-18:00". */
  hours: string
  note: string
}

export type NotifyStaffMember = {
  id: string
  name: string
  /** WhatsApp solo dígitos, ej. 593967491847. */
  phone: string
  /** Días de turno: 0=Lunes ... 6=Domingo (hora de Ecuador). */
  days: number[]
  /** Inicio de turno HH:MM (hora de Ecuador). */
  start: string
  /** Fin de turno HH:MM (hora de Ecuador). */
  end: string
  active: boolean
}

export type BranchSettings = {
  branchId: string
  hours: string[]
  exceptions: ScheduleException[]
  promotions: BranchPromotion[]
  classes: ClassSchedule[]
  /** Números internos que reciben los avisos de esta sede (si está vacío se usan los generales). */
  notifyPhones: string[]
  /** Personas de recepción con horario de turno; reciben el aviso solo cuando están de turno. */
  notifyStaff: NotifyStaffMember[]
}

/**
 * La landing administra información operativa/comercial complementaria por sede:
 * horarios, excepciones por día/feriado y promociones informativas.
 * No edita precios oficiales, personalidad ni instrucciones de IA.
 */
export type ChatbotSettings = {
  branches: BranchSettings[]
  /** Números WhatsApp internos que reciben aviso cuando una conversación pasa a humano. */
  humanNotifyPhones: string[]
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] }

export const DEFAULT_CHATBOT_SETTINGS: ChatbotSettings = { branches: [], humanNotifyPhones: [] }

const HOURS_PATTERN = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/
const DATE_PATTERN = /^20\d\d-\d\d-\d\d$/
const MAX_BRANCHES = 50
const MAX_EXCEPTIONS = 50
const MAX_PROMOTIONS = 20
const MAX_CLASSES = 50

export function defaultBranchSettings(branchId: string): BranchSettings {
  return {
    branchId,
    hours: WEEK_DAYS.map(() => ''),
    exceptions: [],
    promotions: [],
    classes: [],
    notifyPhones: [],
    notifyStaff: [],
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(obj).every((key) => allowed.includes(key))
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

function validateHours(value: unknown, label: string, errors: string[]): string[] {
  const hoursInput = Array.isArray(value) ? value : null
  const invalidHourType = hoursInput ? hoursInput.some((h) => typeof h !== 'string') : true
  const hours = hoursInput ? hoursInput.map((h) => (typeof h === 'string' ? h.trim() : '')) : []
  if (
    !hoursInput ||
    invalidHourType ||
    hours.length !== 7 ||
    hours.some((range) => range !== '' && !isValidRange(range))
  ) {
    errors.push(`${label}: se requieren 7 días con formato HH:MM-HH:MM o vacío`)
  }
  return hours
}

function normalizeClassHours(value: string): string | null {
  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0 || parts.length > 10 || parts.some((part) => !isValidRange(part))) return null
  return parts.join(', ')
}

function validateBranchSettings(
  input: unknown,
  allowedBranchIds: Set<string> | null,
  seenBranchIds: Set<string>,
  errors: string[]
): BranchSettings {
  const branchId = isPlainObject(input) && typeof input.branchId === 'string' ? input.branchId.trim() : ''
  if (
    !isPlainObject(input) ||
    !hasOnlyKeys(input, ['branchId', 'hours', 'exceptions', 'promotions', 'classes', 'notifyPhones', 'notifyStaff'])
  ) {
    errors.push('Sede: la configuración contiene campos no permitidos')
  }
  if (!branchId || branchId.length > 100) {
    errors.push('Sede: identificador inválido')
  } else if (seenBranchIds.has(branchId)) {
    errors.push('Sede: no se puede repetir la misma sede')
  } else {
    seenBranchIds.add(branchId)
    if (allowedBranchIds && !allowedBranchIds.has(branchId)) {
      errors.push('Sede: la sede no pertenece a la empresa o está inactiva')
    }
  }

  const record = isPlainObject(input) ? input : {}
  const hours = validateHours(record.hours, 'Horarios', errors)

  const exceptions: ScheduleException[] = []
  const seenDates = new Set<string>()
  if (!Array.isArray(record.exceptions) || record.exceptions.length > MAX_EXCEPTIONS) {
    errors.push(`Excepciones: máximo ${MAX_EXCEPTIONS} fechas por sede`)
  } else {
    for (const item of record.exceptions) {
      if (!isPlainObject(item) || !hasOnlyKeys(item, ['date', 'closed', 'hours', 'note'])) {
        errors.push('Excepciones: cada fecha solo admite fecha, cerrado, horario y nota')
        continue
      }
      const date = typeof item.date === 'string' ? item.date.trim() : ''
      const closed = item.closed === true
      const specialHours = typeof item.hours === 'string' ? item.hours.trim() : ''
      const note = typeof item.note === 'string' ? item.note.trim() : ''
      if (!isValidDate(date)) {
        errors.push('Excepciones: fecha inválida (usar YYYY-MM-DD)')
        continue
      }
      if (seenDates.has(date)) {
        errors.push(`Excepciones: la fecha ${date} está repetida`)
        continue
      }
      if (typeof item.closed !== 'boolean' || typeof item.note !== 'string' || note.length > 100) {
        errors.push('Excepciones: revisa el estado de cierre y la nota (máximo 100 caracteres)')
        continue
      }
      if (closed && specialHours !== '') {
        errors.push('Excepciones: si está cerrado, el horario especial debe quedar vacío')
        continue
      }
      if (!closed && !isValidRange(specialHours)) {
        errors.push('Excepciones: si está abierto, indica un horario especial válido')
        continue
      }
      seenDates.add(date)
      exceptions.push({ date, closed, hours: closed ? '' : specialHours, note })
    }
  }

  const promotions: BranchPromotion[] = []
  if (!Array.isArray(record.promotions) || record.promotions.length > MAX_PROMOTIONS) {
    errors.push(`Promociones: máximo ${MAX_PROMOTIONS} por sede`)
  } else {
    for (const item of record.promotions) {
      if (!isPlainObject(item) || !hasOnlyKeys(item, ['title', 'description', 'startDate', 'endDate', 'active'])) {
        errors.push('Promociones: cada promoción solo admite título, descripción, fechas y estado')
        continue
      }
      const title = typeof item.title === 'string' ? item.title.trim() : ''
      const description = typeof item.description === 'string' ? item.description.trim() : ''
      const startDate = typeof item.startDate === 'string' ? item.startDate.trim() : ''
      const endDate = typeof item.endDate === 'string' ? item.endDate.trim() : ''
      const active = item.active === true
      if (!title || title.length > 100 || description.length > 300) {
        errors.push('Promociones: título de 1 a 100 y descripción de hasta 300 caracteres')
        continue
      }
      if (!isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate) {
        errors.push('Promociones: fechas inválidas o fecha de inicio posterior al fin')
        continue
      }
      if (typeof item.active !== 'boolean') {
        errors.push('Promociones: estado activo inválido')
        continue
      }
      promotions.push({ title, description, startDate, endDate, active })
    }
  }

  const classes: ClassSchedule[] = []
  if (record.classes !== undefined && record.classes !== null) {
    if (!Array.isArray(record.classes) || record.classes.length > MAX_CLASSES) {
      errors.push(`Disciplinas: máximo ${MAX_CLASSES} horarios por sede`)
    } else {
      for (const item of record.classes) {
        if (!isPlainObject(item) || !hasOnlyKeys(item, ['name', 'days', 'hours', 'note'])) {
          errors.push('Disciplinas: cada horario solo admite nombre, días, horas y nota')
          continue
        }
        const name = typeof item.name === 'string' ? item.name.trim() : ''
        if (!name || name.length > 60) {
          errors.push('Disciplinas: el nombre debe tener de 1 a 60 caracteres')
          continue
        }
        const rawDays = Array.isArray(item.days) ? item.days : []
        if (
          !Array.isArray(item.days) ||
          rawDays.length === 0 ||
          rawDays.some((day) => !Number.isInteger(day) || (day as number) < 0 || (day as number) > 6)
        ) {
          errors.push(`Disciplinas: ${name} debe tener al menos un día válido (0 a 6)`)
          continue
        }
        const days = Array.from(new Set(rawDays as number[])).sort((a, b) => a - b)
        const hours = normalizeClassHours(typeof item.hours === 'string' ? item.hours : '')
        if (!hours) {
          errors.push(`Disciplinas: ${name} debe tener horarios válidos HH:MM-HH:MM separados por coma`)
          continue
        }
        const note = typeof item.note === 'string' ? item.note.trim() : ''
        if ((item.note !== undefined && typeof item.note !== 'string') || note.length > 100) {
          errors.push(`Disciplinas: la nota de ${name} no puede superar 100 caracteres`)
          continue
        }
        classes.push({ name, days, hours, note })
      }
    }
  }

  const notifyPhones = validateNotifyPhoneList(
    record.notifyPhones,
    `Números de aviso de la sede`,
    errors
  )
  const notifyStaff = validateNotifyStaff(record.notifyStaff, errors)

  return { branchId, hours, exceptions, promotions, classes, notifyPhones, notifyStaff }
}

const STAFF_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

function validateNotifyStaff(value: unknown, errors: string[]): NotifyStaffMember[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > 30) {
    errors.push('Recepcionistas: máximo 30 personas por sede')
    return []
  }
  const result: NotifyStaffMember[] = []
  const seenIds = new Set<string>()
  for (const item of value) {
    if (!isPlainObject(item) || !hasOnlyKeys(item, ['id', 'name', 'phone', 'days', 'start', 'end', 'active'])) {
      errors.push('Recepcionistas: cada persona solo admite nombre, número, días, inicio, fin y activo')
      continue
    }
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (!name || name.length > 80) {
      errors.push('Recepcionistas: el nombre debe tener de 1 a 80 caracteres')
      continue
    }
    const phone = typeof item.phone === 'string' || typeof item.phone === 'number'
      ? String(item.phone).replace(/\D/g, '')
      : ''
    if (!/^\d{7,15}$/.test(phone)) {
      errors.push(`Recepcionistas: el número de ${name} no es válido (7 a 15 dígitos)`)
      continue
    }
    const rawDays = Array.isArray(item.days) ? item.days : []
    if (
      rawDays.length === 0 ||
      rawDays.some((day) => !Number.isInteger(day) || (day as number) < 0 || (day as number) > 6)
    ) {
      errors.push(`Recepcionistas: ${name} debe tener al menos un día válido (0 a 6)`)
      continue
    }
    const start = typeof item.start === 'string' ? item.start.trim() : ''
    const end = typeof item.end === 'string' ? item.end.trim() : ''
    if (!STAFF_TIME_PATTERN.test(start) || !STAFF_TIME_PATTERN.test(end)) {
      errors.push(`Recepcionistas: el horario de ${name} debe ser HH:MM`)
      continue
    }
    if (start >= end) {
      errors.push(`Recepcionistas: en ${name} la hora de inicio debe ser menor que la hora de fin`)
      continue
    }
    if (item.active !== undefined && typeof item.active !== 'boolean') {
      errors.push(`Recepcionistas: el estado de ${name} debe ser activo o inactivo`)
      continue
    }
    const rawId = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : `staff-${phone}`
    let id = rawId
    let suffix = 1
    while (seenIds.has(id)) id = `${rawId}-${suffix++}`
    seenIds.add(id)
    result.push({
      id,
      name,
      phone,
      days: Array.from(new Set(rawDays as number[])).sort((a, b) => a - b),
      start,
      end,
      active: item.active !== false,
    })
  }
  return result
}

function validateNotifyPhoneList(
  value: unknown,
  label: string,
  errors: string[]
): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > 20) {
    errors.push(`${label}: máximo 20 números`)
    return []
  }
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string' && typeof item !== 'number') {
      errors.push(`${label}: cada número debe ser texto`)
      continue
    }
    const digits = String(item).replace(/\D/g, '')
    if (!/^\d{7,15}$/.test(digits)) {
      errors.push(`${label}: "${String(item).slice(0, 30)}" no es un número válido (7 a 15 dígitos)`)
      continue
    }
    if (seen.has(digits)) continue
    seen.add(digits)
    result.push(digits)
  }
  return result
}

function validateHumanNotifyPhones(value: unknown, errors: string[]): string[] {
  return validateNotifyPhoneList(value, 'Números de aviso', errors)
}

export type NotifyRecipient = { phone: string; name: string | null }

const WEEKDAY_SHORT_INDEX: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
}

function guayaquilDayAndMinutes(now: Date): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Guayaquil',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const weekday = parts.find((part) => part.type === 'weekday')?.value ?? 'Mon'
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
  return { day: WEEKDAY_SHORT_INDEX[weekday] ?? 0, minutes: hour * 60 + minute }
}

function clockToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

export function isStaffOnShift(staff: NotifyStaffMember, now: Date): boolean {
  if (!staff.active) return false
  const { day, minutes } = guayaquilDayAndMinutes(now)
  if (!staff.days.includes(day)) return false
  return minutes >= clockToMinutes(staff.start) && minutes < clockToMinutes(staff.end)
}

/**
 * Destinatarios del aviso para una sede en un momento dado:
 * 1) recepcionistas de la sede con turno activo ahora (hora de Ecuador);
 * 2) si nadie está de turno, números de aviso de la sede;
 * 3) si la sede no tiene números, números generales.
 */
export function resolveNotifyRecipients(
  settings: ChatbotSettings,
  branchId: string | null | undefined,
  now: Date = new Date()
): NotifyRecipient[] {
  const dedupe = (list: NotifyRecipient[]): NotifyRecipient[] => {
    const seen = new Set<string>()
    const result: NotifyRecipient[] = []
    for (const item of list) {
      const phone = item.phone.replace(/\D/g, '')
      if (!phone || seen.has(phone)) continue
      seen.add(phone)
      result.push({ phone, name: item.name })
    }
    return result
  }
  const branch = branchId ? settings.branches.find((item) => item.branchId === branchId) : undefined
  if (branch) {
    const onShift = branch.notifyStaff
      .filter((staff) => isStaffOnShift(staff, now))
      .map((staff) => ({ phone: staff.phone, name: staff.name }))
    if (onShift.length > 0) return dedupe(onShift)
    if (branch.notifyPhones.length > 0) {
      return dedupe(branch.notifyPhones.map((phone) => ({ phone, name: null })))
    }
  }
  return dedupe(settings.humanNotifyPhones.map((phone) => ({ phone, name: null })))
}

/** Números que reciben el aviso de una sede; si la sede no tiene propios, usa los generales. */
export function resolveNotifyPhonesForBranch(
  settings: ChatbotSettings,
  branchId?: string | null
): string[] {
  if (branchId) {
    const branch = settings.branches.find((item) => item.branchId === branchId)
    if (branch && branch.notifyPhones.length > 0) return branch.notifyPhones
  }
  return settings.humanNotifyPhones
}

/** True si el número pertenece a una persona de recepción o a un número de aviso configurado. */
export function isNotifyRecipientPhone(settings: ChatbotSettings, phone: string): boolean {
  const digits = phone.replace(/\D/g, '')
  if (!digits) return false
  if (settings.humanNotifyPhones.includes(digits)) return true
  return settings.branches.some(
    (branch) =>
      branch.notifyPhones.includes(digits) ||
      branch.notifyStaff.some((staff) => staff.phone === digits)
  )
}

export function validateChatbotSettings(
  input: unknown,
  allowedBranchIds?: Iterable<string>
): ValidationResult<ChatbotSettings> {
  if (!isPlainObject(input)) return { ok: false, errors: ['Configuración inválida'] }

  const errors: string[] = []
  if (!hasOnlyKeys(input, ['branches', 'humanNotifyPhones'])) {
    errors.push('La configuración contiene campos no permitidos. Precios oficiales, personalidad e instrucciones no se editan desde la landing.')
  }

  const allowed = allowedBranchIds ? new Set(allowedBranchIds) : null
  const seenBranchIds = new Set<string>()
  const branches: BranchSettings[] = []

  if (!Array.isArray(input.branches) || input.branches.length > MAX_BRANCHES) {
    errors.push(`Configuración por sede inválida: máximo ${MAX_BRANCHES} sedes`)
  } else {
    for (const branch of input.branches) {
      branches.push(validateBranchSettings(branch, allowed, seenBranchIds, errors))
    }
  }
  const humanNotifyPhones = validateHumanNotifyPhones(input.humanNotifyPhones, errors)

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: { branches, humanNotifyPhones } }
}

/**
 * Si el cliente que guarda configuración (ej. landing) no envía `notifyPhones` por sede,
 * conserva los números de aviso ya guardados para no borrarlos.
 */
export function preserveBranchNotifyPhones(input: unknown, existingBranches: unknown): unknown {
  if (!isPlainObject(input) || !Array.isArray(input.branches)) return input
  const existingParsed = validateChatbotSettings({ branches: existingBranches })
  if (!existingParsed.ok) return input
  const existingByBranch = new Map(
    existingParsed.value.branches.map((branch) => [
      branch.branchId,
      { notifyPhones: branch.notifyPhones, notifyStaff: branch.notifyStaff },
    ])
  )
  return {
    ...input,
    branches: input.branches.map((item) => {
      if (!isPlainObject(item)) return item
      const branchId = typeof item.branchId === 'string' ? item.branchId : ''
      const existing = existingByBranch.get(branchId)
      if (!existing) return item
      let next = item
      if (!('notifyPhones' in item) && existing.notifyPhones.length > 0) {
        next = { ...next, notifyPhones: existing.notifyPhones }
      }
      if (!('notifyStaff' in item) && existing.notifyStaff.length > 0) {
        next = { ...next, notifyStaff: existing.notifyStaff }
      }
      return next
    }),
  }
}

export function parseChatbotSettingsUpdate(
  input: unknown,
  allowedBranchIds?: Iterable<string>
): ValidationResult<{ expectedVersion: number; settings: ChatbotSettings }> {
  if (!isPlainObject(input)) return { ok: false, errors: ['Solicitud inválida'] }

  const errors: string[] = []
  if (!Number.isInteger(input.version) || (input.version as number) < 0) {
    errors.push('Versión de configuración inválida')
  }
  if (!hasOnlyKeys(input, ['version', 'branches', 'humanNotifyPhones'])) {
    errors.push('La solicitud contiene campos no permitidos')
  }

  const { version: _version, ...settingsInput } = input
  const settingsResult = validateChatbotSettings(settingsInput, allowedBranchIds)
  if (!settingsResult.ok) errors.push(...settingsResult.errors)
  if (errors.length > 0 || !settingsResult.ok) return { ok: false, errors }

  return {
    ok: true,
    value: {
      expectedVersion: input.version as number,
      settings: settingsResult.value,
    },
  }
}
