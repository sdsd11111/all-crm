import type { OfficialBranchCatalog, OfficialCatalog } from './catalog'
import { formatGeneralInfo, type GeneralInfo } from './general-info'
import { defaultBranchSettings, WEEK_DAYS, type BranchSettings, type ChatbotSettings } from './settings'

export type ToolWalletAccount = {
  balance: number
  frozen: boolean
}

export type ToolCustomerAccount = {
  membershipActive: boolean
  membershipExpiry: Date | null
  wallet: ToolWalletAccount | null
}

/**
 * Contexto server-side de herramientas. Se construye por petición con datos
 * filtrados por `tenantId`; el modelo nunca recibe este objeto ni el cliente.
 */
export type BotToolContext = {
  tenantId: string
  now: Date
  catalog: OfficialCatalog
  settings: ChatbotSettings
  customer: ToolCustomerAccount | null
  generalInfo?: GeneralInfo | null
  privacyConsentStatus?: string | null
}

export type BotToolControlMode = 'HUMAN' | 'PRIVACY_HOLD' | 'PRIVACY_CONFIRM'

export type ToolExecutionResult = {
  ok: boolean
  /** Datos públicos aptos para devolver al modelo (nunca datos de socio). */
  modelResult?: unknown
  /** Resumen factual que el servidor puede usar sin volver a llamar al modelo. */
  publicSummary?: string
  /** Respuesta factual del servidor para herramientas sensibles o derivaciones. */
  directReply?: string
  handoff?: boolean
  controlMode?: BotToolControlMode
  reset?: boolean
}

export type BotToolDefinition = {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export const BOT_TOOL_DEFINITIONS: BotToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'consultar_planes',
      description: 'Consulta los planes y precios oficiales vigentes de una sede. Es la única fuente para precios.',
      parameters: {
        type: 'object',
        properties: {
          sede: { type: ['string', 'null'], description: 'Nombre, código o id de la sede (ej. Centro, Sur, UTPL).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_horarios',
      description: 'Consulta horarios semanales y excepciones por fecha/feriado de una sede.',
      parameters: {
        type: 'object',
        properties: {
          sede: { type: ['string', 'null'], description: 'Nombre, código o id de la sede.' },
          fecha: { type: ['string', 'null'], description: 'Fecha opcional en formato YYYY-MM-DD para revisar excepción o día específico.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_sedes',
      description: 'Consulta las sedes oficiales, su dirección y teléfono publicado. No incluye precios ni horarios.',
      parameters: {
        type: 'object',
        properties: {
          sede: { type: ['string', 'null'], description: 'Nombre, código o id de la sede. Opcional para listar todas.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_informacion_general',
      description:
        'Consulta información general aprobada del gimnasio: servicios, instalaciones, beneficios y preguntas frecuentes. No contiene precios ni horarios oficiales.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_promociones',
      description: 'Consulta promociones informativas activas y vigentes por sede. No modifican precios oficiales.',
      parameters: {
        type: 'object',
        properties: {
          sede: { type: ['string', 'null'], description: 'Nombre, código o id de la sede. Opcional para consultar todas.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_membresia',
      description: 'Consulta el estado y vencimiento de la membresía del socio actual. El servidor responde directamente.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_saldo',
      description: 'Consulta el saldo disponible de la billetera del socio actual. El servidor responde directamente.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_cashback',
      description: 'Consulta el cashback disponible del socio actual. El servidor responde directamente.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'derivar_privacidad',
      description:
        'Deriva a recepción una solicitud de privacidad, retiro de fotos, oposición o baja de mensajes publicitarios, sin IA ni memoria comercial. Para que un cliente que ya aceptó elimine/borre sus datos usa solicitar_baja_privacidad.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'derivar_humano',
      description: 'Deriva la conversación a recepción humana.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'solicitar_baja_privacidad',
      description:
        'Inicia la baja o eliminación de datos del cliente actual cuando dice "ya no quiero que usen mis datos", "borren todo", "eliminen mis datos" o similar. El servidor pedirá confirmación antes de borrar. Solo aplica a clientes que ya aceptaron el aviso de privacidad.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
]

export const BOT_TOOL_NAMES = BOT_TOOL_DEFINITIONS.map((tool) => tool.function.name)

export const PRIVACY_REPLY =
  'Recibimos tu solicitud de privacidad. La derivamos a recepción para atenderla sin usar inteligencia artificial. No compartas documentos sensibles por este medio.'
export const HUMAN_REPLY = 'Te derivamos con recepción para que una persona te atienda.'
export const PRIVACY_DELETE_CONFIRM_PROMPT =
  '¿Estás seguro de que quieres que eliminemos tus datos? Responde SÍ para confirmar o NO para cancelar.'
export const PRIVACY_DELETE_NOT_ACCEPTED_REPLY =
  'Para eliminar tus datos primero necesitas haber aceptado el aviso de privacidad. Te derivamos con recepción para ayudarte.'

const DAY_MS = 24 * 60 * 60 * 1000
const DATE_PATTERN = /^20\d\d-\d\d-\d\d$/
const GENERIC_BRANCH_TERMS = ['sede', 'sedes', 'sucursal', 'gimnasio', 'club', 'demo', 'prueba', 'local']

class ToolArgumentError extends Error {}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function readOptionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new ToolArgumentError(`El campo ${key} debe ser texto`)
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, 120) : undefined
}

function resolveBranch(
  catalog: OfficialCatalog,
  query: string | undefined
): { branch: OfficialBranchCatalog } | { error: string; sedes: string[] } {
  const branches = catalog.branches
  const sedes = branches.map((branch) => branch.name)
  if (!query) {
    if (branches.length === 1) return { branch: branches[0] }
    return { error: `Indica la sede (${sedes.join(', ')}).`, sedes }
  }

  const trimmed = query.trim()
  const byId = branches.find((branch) => branch.id === trimmed)
  if (byId) return { branch: byId }

  const normalizedQuery = normalize(trimmed)
  const paddedQuery = ` ${normalizedQuery} `
  const fullMatches = branches.filter((branch) => {
    const name = normalize(branch.name)
    const code = normalize(branch.code)
    return (!!name && paddedQuery.includes(` ${name} `)) || (!!code && paddedQuery.includes(` ${code} `))
  })
  if (fullMatches.length === 1) return { branch: fullMatches[0] }
  if (fullMatches.length > 1) {
    return { error: `Mencionaste más de una sede. ¿En cuál quieres consultar: ${sedes.join(', ')}?`, sedes }
  }

  const partialMatches = branches.filter((branch) => {
    const terms = [normalize(branch.name), normalize(branch.code)]
      .flatMap((term) => term.split(' '))
      .filter((term) => term.length >= 3 && !GENERIC_BRANCH_TERMS.includes(term))
    return terms.some((term) => paddedQuery.includes(` ${term} `))
  })
  if (partialMatches.length === 1) return { branch: partialMatches[0] }
  if (partialMatches.length > 1) {
    return { error: `Mencionaste más de una sede. ¿En cuál quieres consultar: ${sedes.join(', ')}?`, sedes }
  }

  return {
    error: `No encontré la sede "${trimmed}". Sedes disponibles: ${sedes.join(', ')}.`,
    sedes,
  }
}

function settingsForBranch(settings: ChatbotSettings, branchId: string): BranchSettings {
  return settings.branches.find((branch) => branch.branchId === branchId) ?? defaultBranchSettings(branchId)
}

function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

function todayInGuayaquil(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function weekdayIndex(date: string): number {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay()
  return (day + 6) % 7
}

function formatDateEs(date: Date): string {
  return date.toLocaleDateString('es-EC', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Guayaquil',
  })
}

function consultarPlanes(context: BotToolContext, args: Record<string, unknown>): ToolExecutionResult {
  const resolved = resolveBranch(context.catalog, readOptionalString(args, 'sede'))
  if ('error' in resolved) {
    return {
      ok: false,
      modelResult: { ok: false, error: resolved.error, sedes: resolved.sedes },
      publicSummary: resolved.error,
    }
  }

  const branch = resolved.branch
  const currency = context.catalog.currency
  if (branch.plans.length === 0) {
    const text = `No hay planes oficiales activos para ${branch.name}. Consulta en recepción.`
    return {
      ok: true,
      modelResult: { ok: true, sede: branch.name, moneda: currency, planes: [] },
      publicSummary: text,
    }
  }

  const planes = branch.plans.map((plan) => ({
    nombre: plan.name,
    precio: plan.price,
    moneda: currency,
    duracionDias: plan.durationDays,
  }))
  const listado = branch.plans
    .map((plan) => `• ${plan.name} — ${currency} ${plan.price} (${plan.durationDays} días)`)
    .join('\n')
  return {
    ok: true,
    modelResult: { ok: true, sede: branch.name, moneda: currency, planes },
    publicSummary: `Planes oficiales de ${branch.name} (${currency}):\n${listado}`,
  }
}

function consultarHorarios(context: BotToolContext, args: Record<string, unknown>): ToolExecutionResult {
  const resolved = resolveBranch(context.catalog, readOptionalString(args, 'sede'))
  if ('error' in resolved) {
    return {
      ok: false,
      modelResult: { ok: false, error: resolved.error, sedes: resolved.sedes },
      publicSummary: resolved.error,
    }
  }

  const branch = resolved.branch
  const fecha = readOptionalString(args, 'fecha')
  if (fecha && !isValidDate(fecha)) {
    const text = 'La fecha debe tener formato YYYY-MM-DD.'
    return { ok: false, modelResult: { ok: false, error: text }, publicSummary: text }
  }

  const branchSettings = settingsForBranch(context.settings, branch.id)
  const hasWeeklyHours = branchSettings.hours.some(Boolean)

  if (fecha) {
    const exception = branchSettings.exceptions.find((item) => item.date === fecha)
    if (exception) {
      const note = exception.note ? ` (${exception.note})` : ''
      const text = exception.closed
        ? `${branch.name} estará cerrado el ${fecha}${note}.`
        : `${branch.name} el ${fecha} tendrá horario especial: ${exception.hours}${note}.`
      return {
        ok: true,
        modelResult: {
          ok: true,
          sede: branch.name,
          fecha,
          tipo: 'excepcion',
          cerrado: exception.closed,
          horario: exception.closed ? null : exception.hours,
          nota: exception.note,
        },
        publicSummary: text,
      }
    }

    if (!hasWeeklyHours) {
      const text = `No hay horarios cargados para ${branch.name}. Consulta el horario vigente en recepción.`
      return {
        ok: true,
        modelResult: {
          ok: true,
          sede: branch.name,
          fecha,
          horarioSemanal: null,
          mensaje: text,
        },
        publicSummary: text,
      }
    }

    const index = weekdayIndex(fecha)
    const range = branchSettings.hours[index] || ''
    const day = WEEK_DAYS[index]
    const text = range
      ? `${branch.name} el ${day.toLowerCase()} ${fecha} atiende de ${range}.`
      : `${branch.name} el ${day.toLowerCase()} ${fecha} estará cerrado.`
    return {
      ok: true,
      modelResult: {
        ok: true,
        sede: branch.name,
        fecha,
        tipo: 'dia_semana',
        dia: day,
        horario: range || null,
      },
      publicSummary: text,
    }
  }

  if (!hasWeeklyHours) {
    const text = `No hay horarios cargados para ${branch.name}. Consulta el horario vigente en recepción.`
    return {
      ok: true,
      modelResult: {
        ok: true,
        sede: branch.name,
        horarioSemanal: null,
        mensaje: text,
      },
      publicSummary: text,
    }
  }

  const weekly = Object.fromEntries(
    WEEK_DAYS.map((day, index) => [day, branchSettings.hours[index] || 'Cerrado'])
  )
  const exceptions = branchSettings.exceptions.map((item) => ({
    fecha: item.date,
    cerrado: item.closed,
    horario: item.closed ? null : item.hours,
    nota: item.note,
  }))
  const scheduleText = WEEK_DAYS.map((day, index) => `${day}: ${branchSettings.hours[index] || 'Cerrado'}`).join('\n')
  const exceptionsText = exceptions.length
    ? `\nExcepciones:\n${exceptions
        .map((item) =>
          item.cerrado
            ? `• ${item.fecha}: Cerrado${item.nota ? ` (${item.nota})` : ''}`
            : `• ${item.fecha}: ${item.horario}${item.nota ? ` (${item.nota})` : ''}`
        )
        .join('\n')}`
    : ''
  return {
    ok: true,
    modelResult: { ok: true, sede: branch.name, horarioSemanal: weekly, excepciones: exceptions },
    publicSummary: `Horarios de ${branch.name}:\n${scheduleText}${exceptionsText}`,
  }
}

function consultarSedes(context: BotToolContext, args: Record<string, unknown>): ToolExecutionResult {
  const sede = readOptionalString(args, 'sede')
  let branches: OfficialBranchCatalog[]
  if (sede) {
    const resolved = resolveBranch(context.catalog, sede)
    if ('error' in resolved) {
      return {
        ok: false,
        modelResult: { ok: false, error: resolved.error, sedes: resolved.sedes },
        publicSummary: resolved.error,
      }
    }
    branches = [resolved.branch]
  } else {
    branches = context.catalog.branches
  }

  const sedes = branches.map((branch) => ({
    nombre: branch.name,
    direccion: branch.address,
    telefono: branch.phone,
    esPrincipal: branch.isMain,
  }))
  const lines = branches.map((branch) => {
    const parts = [`• ${branch.name}${branch.isMain ? ' (principal)' : ''}`]
    if (branch.address) parts.push(`  Dirección: ${branch.address}`)
    if (branch.phone) parts.push(`  Teléfono: ${branch.phone}`)
    if (!branch.address && !branch.phone) parts.push('  Sin dirección ni teléfono publicados en el sistema.')
    return parts.join('\n')
  })
  const card = 'Para precios consulta los planes oficiales y para horarios consulta los horarios de la sede.'
  return {
    ok: true,
    modelResult: { ok: true, sedes, nota: card },
    publicSummary: `Sedes oficiales:\n${lines.join('\n')}\n${card}`,
  }
}

function consultarInformacionGeneral(context: BotToolContext): ToolExecutionResult {
  const info = context.generalInfo
  const note = 'No contiene precios ni horarios oficiales; para eso usa consultar_planes o consultar_horarios.'
  if (!info) {
    const text = 'No hay información general aprobada cargada para esta empresa. Consulta en recepción.'
    return {
      ok: false,
      modelResult: { ok: false, error: text },
      publicSummary: text,
    }
  }
  const formatted = formatGeneralInfo(info)
  if (!formatted) {
    const text = 'No hay información general aprobada cargada para esta empresa. Consulta en recepción.'
    return {
      ok: false,
      modelResult: { ok: false, error: text },
      publicSummary: text,
    }
  }
  return {
    ok: true,
    modelResult: { ok: true, informacion: info, nota: note },
    publicSummary: `${formatted}\n\n${note}`,
  }
}

const PROMOTIONS_NOTE = 'Las promociones son informativas y no modifican el precio oficial del plan.'

type ActivePromotionInfo = {
  sede: string
  titulo: string
  detalle: string
  vigenteHasta: string
}

function collectActivePromotions(
  context: BotToolContext,
  sede: string | undefined
):
  | { ok: true; branches: OfficialBranchCatalog[]; today: string; promociones: ActivePromotionInfo[] }
  | { ok: false; error: string; sedes: string[] } {
  const today = todayInGuayaquil(context.now)
  const branches: OfficialBranchCatalog[] = []
  if (sede) {
    const resolved = resolveBranch(context.catalog, sede)
    if ('error' in resolved) return { ok: false, error: resolved.error, sedes: resolved.sedes }
    branches.push(resolved.branch)
  } else {
    branches.push(...context.catalog.branches)
  }
  const promociones = branches.flatMap((branch) => {
    const branchSettings = settingsForBranch(context.settings, branch.id)
    return branchSettings.promotions
      .filter((promo) => promo.active && promo.startDate <= today && promo.endDate >= today)
      .map((promo) => ({
        sede: branch.name,
        titulo: promo.title,
        detalle: promo.description,
        vigenteHasta: promo.endDate,
      }))
  })
  return { ok: true, branches, today, promociones }
}

export function buildActivePromotionsAnnouncement(
  context: BotToolContext
): { text: string; titles: string[] } | null {
  const collected = collectActivePromotions(context, undefined)
  if (!collected.ok || collected.promociones.length === 0) return null
  const listado = collected.promociones
    .map((promo) => `• ${promo.sede}: ${promo.titulo} — ${promo.detalle} (vigente hasta ${promo.vigenteHasta})`)
    .join('\n')
  return {
    text: `📢 *Promociones vigentes:*\n${listado}\n${PROMOTIONS_NOTE}`,
    titles: collected.promociones.map((promo) => promo.titulo),
  }
}

function consultarPromociones(context: BotToolContext, args: Record<string, unknown>): ToolExecutionResult {
  const sede = readOptionalString(args, 'sede')
  const collected = collectActivePromotions(context, sede)
  if (!collected.ok) {
    return {
      ok: false,
      modelResult: { ok: false, error: collected.error, sedes: collected.sedes },
      publicSummary: collected.error,
    }
  }
  const { branches, today, promociones } = collected
  const note = PROMOTIONS_NOTE

  if (promociones.length === 0) {
    const text = `No hay promociones activas vigentes${sede ? ` para ${branches[0].name}` : ''}. ${note}`
    return {
      ok: true,
      modelResult: { ok: true, fecha: today, promociones: [], nota: note },
      publicSummary: text,
    }
  }

  const listado = promociones
    .map((promo) => `• ${promo.sede}: ${promo.titulo} — ${promo.detalle} (vigente hasta ${promo.vigenteHasta})`)
    .join('\n')
  return {
    ok: true,
    modelResult: { ok: true, fecha: today, promociones, nota: note },
    publicSummary: `${listado}\n${note}`,
  }
}

function consultarMembresia(context: BotToolContext): ToolExecutionResult {
  const customer = context.customer
  if (!customer) {
    return {
      ok: true,
      directReply:
        'No encontramos una membresía registrada con este número. Si crees que es un error, consulta en recepción.',
    }
  }

  const expiry = customer.membershipExpiry ? new Date(customer.membershipExpiry) : null
  let text: string
  if (!expiry) {
    text = 'No registras una mensualidad activa en este momento.'
  } else {
    const expiryText = formatDateEs(expiry)
    const cashbackDeadline = new Date(expiry.getTime() + 30 * DAY_MS)
    const daysExpiryRemaining = Math.ceil((expiry.getTime() - context.now.getTime()) / DAY_MS)
    const daysCbRemaining = Math.ceil((cashbackDeadline.getTime() - context.now.getTime()) / DAY_MS)
    if (daysExpiryRemaining > 0) {
      text = `Tu membresía está activa. Vence el ${expiryText} (${daysExpiryRemaining} días restantes). La vigencia de tu cashback es hasta el ${formatDateEs(cashbackDeadline)}.`
    } else if (daysCbRemaining > 0) {
      text = `Tu membresía finalizó el ${expiryText}. Tienes período de gracia para tu cashback hasta el ${formatDateEs(cashbackDeadline)} (${daysCbRemaining} días restantes).`
    } else {
      text = `Tu membresía está inactiva (finalizó el ${expiryText}). Renueva tu membresía en recepción para reactivar beneficios.`
    }
  }
  return { ok: true, directReply: text }
}

function consultarBilletera(context: BotToolContext, kind: 'saldo' | 'cashback'): ToolExecutionResult {
  const wallet = context.customer?.wallet ?? null
  if (!context.customer || !wallet) {
    return {
      ok: true,
      directReply:
        'No encontramos una billetera registrada con este número. Si crees que es un error, consulta en recepción.',
    }
  }

  // Misma regla de visualización de Club: si está congelado, el saldo efectivo es 0.
  const effectiveBalance = wallet.frozen ? 0 : wallet.balance
  const amount = `$${effectiveBalance.toFixed(2)} USD`
  let text =
    kind === 'saldo'
      ? `Tu saldo disponible es ${amount}.`
      : `Tu cashback disponible es ${amount}.`
  if (wallet.frozen) {
    text += ' Tu cashback está congelado. Renueva tu membresía en recepción para reactivarlo.'
  }
  return { ok: true, directReply: text }
}

/**
 * Ejecuta una herramienta con autoridad server-side.
 * Los argumentos del modelo solo pueden elegir sede/fecha; nunca tenant, cliente
 * ni datos de cuenta. Los datos de cuenta se responden directamente al usuario.
 */
export function executeBotTool(
  name: string,
  rawArgs: unknown,
  context: BotToolContext
): ToolExecutionResult {
  try {
    const args = isPlainObject(rawArgs) ? rawArgs : {}
    switch (name) {
      case 'consultar_planes':
        return consultarPlanes(context, args)
      case 'consultar_horarios':
        return consultarHorarios(context, args)
      case 'consultar_sedes':
        return consultarSedes(context, args)
      case 'consultar_informacion_general':
        return consultarInformacionGeneral(context)
      case 'consultar_promociones':
        return consultarPromociones(context, args)
      case 'consultar_membresia':
        return consultarMembresia(context)
      case 'consultar_saldo':
        return consultarBilletera(context, 'saldo')
      case 'consultar_cashback':
        return consultarBilletera(context, 'cashback')
      case 'derivar_privacidad':
        return {
          ok: true,
          directReply: PRIVACY_REPLY,
          handoff: true,
          controlMode: 'PRIVACY_HOLD',
        }
      case 'derivar_humano':
        return {
          ok: true,
          directReply: HUMAN_REPLY,
          handoff: true,
          controlMode: 'HUMAN',
        }
      case 'solicitar_baja_privacidad':
        if (context.privacyConsentStatus !== 'ACCEPTED') {
          return {
            ok: true,
            directReply: PRIVACY_DELETE_NOT_ACCEPTED_REPLY,
            handoff: true,
            controlMode: 'HUMAN',
          }
        }
        return {
          ok: true,
          directReply: PRIVACY_DELETE_CONFIRM_PROMPT,
          handoff: true,
          controlMode: 'PRIVACY_CONFIRM',
        }
      default:
        return {
          ok: false,
          modelResult: { ok: false, error: 'Herramienta no permitida.' },
          publicSummary: 'No puedo usar esa herramienta.',
        }
    }
  } catch (error) {
    const message = error instanceof ToolArgumentError ? error.message : 'No se pudo consultar la información.'
    return {
      ok: false,
      modelResult: { ok: false, error: message },
      publicSummary: 'No pude consultar esa información. Te derivo con recepción.',
    }
  }
}
