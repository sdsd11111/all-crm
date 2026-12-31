import { resolveBranchByAlias, type OfficialBranchCatalog, type OfficialCatalog } from './catalog'
import { formatGeneralInfo, type GeneralInfo } from './general-info'
import {
  defaultBranchSettings,
  validateChatbotSettings,
  WEEK_DAYS,
  type BranchSettings,
  type ChatbotSettings,
} from './settings'
import { calculateDistancesToBranches, type DistanceOptions } from './distance'
import { buildEnrollmentStart, type EnrollmentStartInfo } from './enrollment'
import { getChatbotDb } from './db'
import {
  applyAdminPromotion,
  applyAdminScheduleException,
  applyAdminWeeklySchedule,
  type AdminSettingsMutationResult,
} from './admin-settings'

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
  /** true solo si el número que escribe está en la whitelist de administradores del chatbot. */
  isAdminPhone?: boolean
  /** Emite el enlace de edición de usos de privacidad para el cliente actual (lo provee el worker). */
  requestPrivacyEditLink?: () => Promise<
    { ok: true; message: string } | { ok: false; reason: string }
  >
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
  /** Motivo legible de la derivación (para logs de incidencias). */
  handoffReason?: string
  /** Resumen fijo para el aviso a recepción cuando la derivación viene de una herramienta. */
  handoffSummary?: string
  reset?: boolean
  /** La herramienta mostró promociones vigentes al usuario. */
  promotionsShown?: boolean
  /** La herramienta inició el flujo guiado de pre-inscripción (con datos ya conocidos si los hubo). */
  enrollmentStart?: EnrollmentStartInfo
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
          sede: { type: ['string', 'null'], description: 'Nombre, código, id o apodo de la sede (ej. Centro, Sur, UTPL/Jaguares). "La técnica", "Marista" o "Jaguares" = sede UTPL; "la Nacional" o "la Nasa" = sede Sur (frente a la UNL).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_horarios',
      description:
        'Consulta horarios semanales, excepciones por fecha/feriado y horarios de disciplinas/clases (MMA, Bailoterapia, Calistenia, Funcional, Bodypump, Spa) de una sede.',
      parameters: {
        type: 'object',
        properties: {
          sede: { type: ['string', 'null'], description: 'Nombre, código, id o apodo de la sede (ej. Centro, Sur, UTPL/Jaguares). "La técnica", "Marista" o "Jaguares" = sede UTPL; "la Nacional" o "la Nasa" = sede Sur (frente a la UNL).' },
          fecha: { type: ['string', 'null'], description: 'Fecha opcional en formato YYYY-MM-DD para revisar excepción o día específico.' },
          disciplina: {
            type: ['string', 'null'],
            description: 'Disciplina o clase opcional: MMA, Bailoterapia, Calistenia, Funcional, Bodypump, Spa, etc.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_sedes',
      description: 'Consulta las sedes oficiales y su dirección publicada. No incluye teléfonos, precios ni horarios.',
      parameters: {
        type: 'object',
        properties: {
          sede: { type: ['string', 'null'], description: 'Nombre, código, id o apodo de la sede a consultar. Omitir solo si el cliente aún no dijo cuál: la herramienta le preguntará primero en qué sede quiere consultar. "La técnica", "Marista" o "Jaguares" = sede UTPL; "la Nacional" o "la Nasa" = sede Sur.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calcular_distancia_sedes',
      description:
        'Calcula distancia y tiempo aproximado en auto desde la dirección, barrio, sector o referencia del cliente hasta las sedes activas con ubicación configurada. Devuelve las sedes ordenadas de la más cercana a la más lejana (OpenStreetMap/OSRM).',
      parameters: {
        type: 'object',
        properties: {
          direccion: {
            type: ['string', 'null'],
            description:
              'Dirección, barrio, sector o referencia textual que indicó el cliente (ej. "Cuxibamba y Ancón", "Av. Pío Jaramillo").',
          },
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
      description:
        'Consulta promociones informativas activas y vigentes del gimnasio (son generales, no dependen de la sede). Úsala cuando el cliente pregunte por promociones o acepte que se las muestren. No modifican precios oficiales.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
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
        'Deriva a recepción una solicitud de privacidad, oposición o queja sobre contenido ya publicado, sin IA ni memoria comercial. Si el cliente ya aceptó el aviso y solo quiere revisar, cambiar o retirar sus usos opcionales usa editar_privacidad. Para que un cliente que ya aceptó elimine/borre sus datos usa solicitar_baja_privacidad.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'derivar_humano',
      description:
        'Deriva la conversación a recepción humana. Indica siempre en motivo por qué se deriva (ej. el cliente pidió hablar con una persona, reclamo, consulta fuera de la información disponible).',
      parameters: {
        type: 'object',
        properties: {
          motivo: {
            type: ['string', 'null'],
            description: 'Motivo breve de la derivación para el registro interno.',
          },
        },
        additionalProperties: false,
      },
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
  {
    type: 'function',
    function: {
      name: 'editar_privacidad',
      description:
        'Envía al cliente actual su enlace personal para revisar, marcar o desmarcar los usos opcionales de su aviso de privacidad ya aceptado (por ejemplo si quiere dejar de recibir promociones, retirar el uso de su imagen o cambiar sus autorizaciones). Úsala solo cuando el cliente pida explícitamente cambiar, revisar o retirar sus autorizaciones o usos de privacidad; no la uses por menciones sueltas de fotos, imágenes o publicidad. Para eliminar o borrar todos sus datos usa solicitar_baja_privacidad.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'iniciar_inscripcion',
      description:
        'Inicia la pre-inscripción guiada de un nuevo socio por WhatsApp. Úsala cuando el cliente diga que quiere inscribirse, pre-inscribirse, preinscribirse, matricularse, matricular, sacar su matrícula, registrarse, enrolarse o unirse al gimnasio (por ejemplo: "me quiero matricular", "quiero matricularme"). Antes de llamarla revisa el historial y pasa en sus argumentos los datos que el cliente ya mencionó (sede, plan, nombres, apellidos) para no volver a preguntarlos; nunca pases cédula. El servidor guiará el flujo paso a paso.',
      parameters: {
        type: 'object',
        properties: {
          sede: {
            type: ['string', 'null'],
            description: 'Sede que mencionó el cliente (Centro, Sur, UTPL/Jaguares), si la dijo. "La técnica", "Marista" o "Jaguares" = UTPL; "la Nacional" o "la Nasa" = Sur.',
          },
          plan: {
            type: ['string', 'null'],
            description: 'Nombre o número del plan que el cliente ya mencionó o quiere, si lo dijo.',
          },
          nombres: {
            type: ['string', 'null'],
            description: 'Nombres del cliente (2 nombres) si ya los dio en la conversación.',
          },
          apellidos: {
            type: ['string', 'null'],
            description: 'Apellidos del cliente (2 apellidos) si ya los dio en la conversación.',
          },
        },
        additionalProperties: false,
      },
    },
  },
]

export const BOT_TOOL_NAMES = BOT_TOOL_DEFINITIONS.map((tool) => tool.function.name)

export const ADMIN_TOOL_DEFINITIONS: BotToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'admin_actualizar_horario_semanal',
      description:
        'SOLO número autorizado del gimnasio. Cambia el horario semanal fijo de una sede o de todas para uno o varios días de la semana. Ejemplos: "los viernes en Sur abrimos de 08:00 a 13:00", "el domingo cerrado en todas". No usar para fechas específicas (para eso usa admin_registrar_excepcion_horario).',
      parameters: {
        type: 'object',
        properties: {
          sede: { type: 'string', description: 'Sede (Centro, Sur, UTPL/Jaguares) o "todas".' },
          dias: {
            type: 'array',
            items: { type: 'string' },
            description: 'Días de la semana: lunes, martes, miércoles, jueves, viernes, sábado, domingo.',
          },
          abierto: { type: 'boolean', description: 'true si abre con el horario indicado; false si cierra todo el día.' },
          horario: {
            type: ['string', 'null'],
            description: 'Rango horario HH:MM-HH:MM si abierto=true (ej. 08:00-13:00).',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'admin_registrar_excepcion_horario',
      description:
        'SOLO número autorizado del gimnasio. Registra un cierre o un horario especial para fechas específicas (no cambia el horario semanal fijo). Ejemplos: "el lunes cerramos en Centro", "el 25 de diciembre cerrado en todas", "el 31 de diciembre en Sur de 08:00 a 13:00".',
      parameters: {
        type: 'object',
        properties: {
          sede: { type: 'string', description: 'Sede (Centro, Sur, UTPL/Jaguares) o "todas".' },
          fechas: {
            type: 'array',
            items: { type: 'string' },
            description: 'Fechas exactas en formato YYYY-MM-DD (una por cada día afectado).',
          },
          cerrado: { type: 'boolean', description: 'true si cierra todo el día; false si tiene horario especial.' },
          horario: {
            type: ['string', 'null'],
            description: 'Rango horario HH:MM-HH:MM si cerrado=false (ej. 08:00-13:00).',
          },
          nota: { type: ['string', 'null'], description: 'Motivo breve opcional (ej. feriado, mantenimiento).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'admin_gestionar_promocion',
      description:
        'SOLO número autorizado del gimnasio. Crea, actualiza o desactiva una promoción informativa por sede con fechas de vigencia. Ejemplos: "crea una promoción del 1 al 15 de enero: ...", "desactiva la promoción ...".',
      parameters: {
        type: 'object',
        properties: {
          accion: {
            type: 'string',
            enum: ['crear', 'actualizar', 'desactivar'],
            description: 'Acción a realizar sobre la promoción.',
          },
          sede: { type: 'string', description: 'Sede (Centro, Sur, UTPL/Jaguares) o "todas".' },
          titulo: { type: 'string', description: 'Título de la promoción.' },
          descripcion: { type: ['string', 'null'], description: 'Detalle de la promoción (máximo 300 caracteres).' },
          fechaInicio: { type: ['string', 'null'], description: 'Fecha de inicio YYYY-MM-DD.' },
          fechaFin: { type: ['string', 'null'], description: 'Fecha de fin YYYY-MM-DD.' },
          activa: { type: ['boolean', 'null'], description: 'Estado activo de la promoción.' },
        },
        additionalProperties: false,
      },
    },
  },
]

export const ADMIN_TOOL_NAMES = ADMIN_TOOL_DEFINITIONS.map((tool) => tool.function.name)

export const PRIVACY_REPLY =
  'Recibimos tu solicitud de privacidad. Te derivamos con nuestro equipo de recepción para que te atiendan personalmente. Por tu seguridad, no compartas documentos sensibles por este medio.'
export const PRIVACY_REACTIVATION_HINT =
  'Si quieres volver a conversar con el asistente, toca "Aceptar y conversar" y acepta el aviso de privacidad.'
export const HUMAN_REPLY = 'Te derivamos con recepción para que una persona te atienda.'
export const PRIVACY_DELETE_CONFIRM_PROMPT =
  '¿Estás seguro de que quieres que eliminemos tus datos? Responde SÍ para confirmar o NO para cancelar.'
export const PRIVACY_DELETE_NOT_ACCEPTED_REPLY =
  'Para eliminar tus datos primero necesitas haber aceptado el aviso de privacidad. Te derivamos con recepción para ayudarte.'
export const PRIVACY_EDIT_NOT_ACCEPTED_REPLY =
  'No tienes un aviso de privacidad aceptado para editar en este momento. Te derivamos con recepción para ayudarte.'
export const PRIVACY_EDIT_LINK_FAILED_REPLY =
  'No pude generar tu enlace de privacidad en este momento. Te derivamos con recepción para ayudarte.'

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

function formatClassDays(days: number[]): string {
  const sorted = Array.from(new Set(days.filter((day) => day >= 0 && day <= 6))).sort((a, b) => a - b)
  if (sorted.length === 0) return ''
  if (sorted.length === 7) return 'Lunes a domingo'
  if (sorted.length === 5 && sorted.every((day, index) => day === index)) return 'Lunes a viernes'
  const groups: string[] = []
  let start = sorted[0]
  let previous = sorted[0]
  const pushGroup = () => {
    if (start === previous) groups.push(WEEK_DAYS[start].toLowerCase())
    else if (previous - start >= 2) groups.push(`${WEEK_DAYS[start].toLowerCase()} a ${WEEK_DAYS[previous].toLowerCase()}`)
    else groups.push(`${WEEK_DAYS[start].toLowerCase()} y ${WEEK_DAYS[previous].toLowerCase()}`)
  }
  for (let index = 1; index < sorted.length; index += 1) {
    const day = sorted[index]
    if (day === previous + 1) {
      previous = day
    } else {
      pushGroup()
      start = day
      previous = day
    }
  }
  pushGroup()
  if (groups.length === 1) return groups[0].charAt(0).toUpperCase() + groups[0].slice(1)
  const text = `${groups.slice(0, -1).join(', ')} y ${groups[groups.length - 1]}`
  return text.charAt(0).toUpperCase() + text.slice(1)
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

  const aliasBranch = resolveBranchByAlias(branches, trimmed)
  if (aliasBranch) return { branch: aliasBranch }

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
  const branch = settings.branches.find((item) => item.branchId === branchId) ?? defaultBranchSettings(branchId)
  return { ...branch, classes: Array.isArray(branch.classes) ? branch.classes : [] }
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

  const isBaseMonthly = (name: string) => {
    const normalized = normalize(name)
    return (
      normalized === 'mensual' ||
      normalized === 'mensualidad' ||
      normalized === 'mensualidad estandar'
    )
  }
  const displayPlanName = (name: string) => {
    const normalized = normalize(name)
    return normalized === 'mensual' || normalized === 'mensualidad' ? 'Mensualidad Estándar' : name
  }
  const orderedPlans = [...branch.plans].sort((a, b) => {
    const baseDiff = Number(isBaseMonthly(b.name)) - Number(isBaseMonthly(a.name))
    if (baseDiff !== 0) return baseDiff
    const priceDiff = Number(a.price) - Number(b.price)
    if (Number.isFinite(priceDiff) && priceDiff !== 0) return priceDiff
    return a.name.localeCompare(b.name)
  })
  const planes = orderedPlans.map((plan) => ({
    nombre: displayPlanName(plan.name),
    precio: plan.price,
    moneda: currency,
    duracionDias: plan.durationDays,
  }))
  const toModelPlan = (plan: (typeof planes)[number]) => ({
    nombre: plan.nombre,
    precio: plan.precio,
    moneda: plan.moneda,
  })
  const monthlyPlans = planes.filter((plan) => plan.duracionDias >= 25 && plan.duracionDias <= 35)
  const planBase =
    monthlyPlans.find((plan) => isBaseMonthly(plan.nombre)) ??
    monthlyPlans.find((plan) => /(mensualidad estandar|plan mensual|\bmensual\b)/.test(normalize(plan.nombre))) ??
    monthlyPlans[0] ??
    null
  const planesEstudiante = monthlyPlans.filter(
    (plan) =>
      plan !== planBase &&
      /\b(unl|utpl|estudiante)\b/.test(normalize(plan.nombre))
  )
  const planesPareja = planes.filter((plan) => /\bpareja\b/.test(normalize(plan.nombre)))
  const otrosPlanes = planes.filter((plan) => plan !== planBase && !planesEstudiante.includes(plan))
  const listado = planes
    .map((plan) => `• ${plan.nombre} — ${currency} ${plan.precio}`)
    .join('\n')
  const branchLabel = normalize(`${branch.name} ${branch.code}`)
  const isUtplBranch = /\b(utpl|jaguares)\b/.test(branchLabel)
  const branchGuide = isUtplBranch
    ? ' Esta es la sede UTPL/Jaguares (también llamada Jaguares UTPL, la técnica o la Marista). Sus únicos planes oficiales son los de esta lista: el plan base es planBase y no existe aquí el Plan UNL ni el Plan UTPL (esos planes de estudiante son solo de Centro y Sur y no aparecen en esta lista); no los ofrezcas ni menciones en esta sede. Si el cliente es estudiante o trabajador de la UTPL, estos son los precios que le corresponden.'
    : ' Esta es una sede Centro/Sur. Sus únicos planes oficiales son los de esta lista; los planes de estudiante UNL/UTPL son los que aparecen en planesEstudiante (si están en la lista, Plan UNL y Plan UTPL). El Plan UTPL es un plan de estudiante de esta sede, no la sede UTPL/Jaguares (esa es otra sede con otros precios). No mezcles precios de la sede UTPL/Jaguares.'
  return {
    ok: true,
    modelResult: {
      ok: true,
      sede: branch.name,
      moneda: currency,
      planBase: planBase ? toModelPlan(planBase) : null,
      planesEstudiante: planesEstudiante.map(toModelPlan),
      planesPareja: planesPareja.map(toModelPlan),
      otrosPlanes: otrosPlanes.map(toModelPlan),
      planes: planes.map(toModelPlan),
      guia:
        'En una consulta general responde primero con planBase y, si existe, menciona brevemente planesEstudiante (UNL/UTPL). Luego pregunta si quiere conocer otras duraciones o variantes. No listes todos los planes salvo que el cliente pida la lista completa. Si pregunta por un plan para dos personas, con su pareja o acompañante y existe plan en planesPareja, responde con ese plan y su precio oficial total tal como aparece en planesPareja; no derives a recepción en ese caso. No dividas ni calcules el precio por persona ni totales: usa solo el precio oficial del plan. Al dar el nombre y precio de un plan, no agregues la duración en días (no digas "por 30 días" ni "(30 días)"); menciona la duración solo si el cliente la pregunta explícitamente.' +
        branchGuide,
    },
    publicSummary: `${listado}\n\nPlanes oficiales de ${branch.name} (${currency})`,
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
  const disciplina = readOptionalString(args, 'disciplina')
  if (fecha && !isValidDate(fecha)) {
    const text = 'La fecha debe tener formato YYYY-MM-DD.'
    return { ok: false, modelResult: { ok: false, error: text }, publicSummary: text }
  }

  const branchSettings = settingsForBranch(context.settings, branch.id)

  if (disciplina) {
    const target = normalize(disciplina)
    const matches = branchSettings.classes.filter((item) => {
      const name = normalize(item.name)
      return name === target || name.includes(target) || target.includes(name)
    })
    if (matches.length === 0) {
      const text = `No hay horarios de ${disciplina} cargados para ${branch.name}. Consulta en recepción.`
      return {
        ok: true,
        modelResult: { ok: true, sede: branch.name, disciplina, clases: [], mensaje: text },
        publicSummary: text,
      }
    }
    const classLines = matches.map((item) => {
      const hours = item.hours
        .split(',')
        .map((range) => range.trim().replace('-', ' a '))
        .filter(Boolean)
        .join(', ')
      const note = item.note ? ` (${item.note})` : ''
      return `• ${formatClassDays(item.days)}: ${hours}${note}`
    })
    const text = `Horarios de ${matches[0].name} en ${branch.name}:\n${classLines.join('\n')}`
    return {
      ok: true,
      modelResult: {
        ok: true,
        sede: branch.name,
        disciplina,
        clases: matches.map((item) => ({
          nombre: item.name,
          dias: item.days.map((day) => WEEK_DAYS[day]),
          horarios: item.hours.split(',').map((range) => range.trim()).filter(Boolean),
          nota: item.note,
        })),
        texto: text,
      },
      publicSummary: text,
    }
  }

  const classNames = Array.from(new Set(branchSettings.classes.map((item) => item.name)))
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
  const classesText = classNames.length
    ? `\n\nDisciplinas con horario disponible: ${classNames.join(', ')}.`
    : ''
  return {
    ok: true,
    modelResult: {
      ok: true,
      sede: branch.name,
      horarioSemanal: weekly,
      excepciones: exceptions,
      disciplinasDisponibles: classNames,
    },
    publicSummary: `Horarios de ${branch.name}:\n${scheduleText}${exceptionsText}${classesText}`,
  }
}

function consultarSedes(context: BotToolContext, args: Record<string, unknown>): ToolExecutionResult {
  const sede = readOptionalString(args, 'sede')
  // Varias sedes sin indicar cuál: primero preguntar la sede (con botones en el worker),
  // nunca enviar todas las direcciones y mapas de golpe.
  if (!sede && context.catalog.branches.length > 1) {
    const names = context.catalog.branches.map((branch) => branch.name)
    const question = `¿En qué sede quieres consultar? ${names.join(', ')}.`
    return {
      ok: true,
      directReply: question,
      modelResult: {
        ok: true,
        requiereSede: true,
        sedes: names,
        mensaje:
          'Primero pregunta al cliente en qué sede quiere consultar. No envíes direcciones ni mapas de todas las sedes hasta que elija una.',
      },
      publicSummary: question,
    }
  }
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
    esPrincipal: branch.isMain,
    enlaceMapa: branch.mapUrl,
  }))
  const lines = branches.map((branch) => {
    const parts = [`• ${branch.name}${branch.isMain ? ' (principal)' : ''}`]
    if (branch.address) parts.push(`  Dirección: ${branch.address}`)
    if (!branch.address) parts.push('  Sin dirección publicada en el sistema.')
    parts.push(`  Mapa: ${branch.mapUrl}`)
    return parts.join('\n')
  })
  const card =
    'Para precios consulta los planes oficiales y para horarios consulta los horarios de la sede. Comparte el enlace de mapa solo de la sede consultada.'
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

const PROMOTIONS_NOTE =
  'Las promociones son informativas y no modifican el precio oficial del plan. Si el cliente dice que quiere usar, aprovechar o inscribirse con una promoción, no la apliques ni calcules descuentos: usa derivar_humano indicando el motivo y responde que recepción le confirmará las condiciones.'

type ActivePromotionInfo = {
  titulo: string
  detalle: string
  vigenteHasta: string
}

function gymPromotions(settings: ChatbotSettings): BranchSettings['promotions'] {
  const seen = new Set<string>()
  const result: BranchSettings['promotions'] = []
  for (const branch of settings.branches) {
    for (const promo of branch.promotions) {
      const key = JSON.stringify([promo.title, promo.description, promo.startDate, promo.endDate, promo.active])
      if (seen.has(key)) continue
      seen.add(key)
      result.push(promo)
    }
  }
  return result
}

function collectActivePromotions(context: BotToolContext): {
  today: string
  promociones: ActivePromotionInfo[]
} {
  const today = todayInGuayaquil(context.now)
  const promociones = gymPromotions(context.settings)
    .filter((promo) => promo.active && promo.startDate <= today && promo.endDate >= today)
    .map((promo) => ({
      titulo: promo.title,
      detalle: promo.description,
      vigenteHasta: promo.endDate,
    }))
  return { today, promociones }
}

export const PROMOTION_OFFER_TEXT = 'Por cierto, ¿te gustaría conocer nuestras promociones vigentes?'

export function buildActivePromotionsOffer(context: BotToolContext): string | null {
  const { promociones } = collectActivePromotions(context)
  if (promociones.length === 0) return null
  return PROMOTION_OFFER_TEXT
}

function consultarPromociones(context: BotToolContext): ToolExecutionResult {
  const { today, promociones } = collectActivePromotions(context)
  const note = PROMOTIONS_NOTE

  if (promociones.length === 0) {
    const text = `No hay promociones activas vigentes. ${note}`
    return {
      ok: true,
      modelResult: { ok: true, fecha: today, promociones: [], nota: note },
      publicSummary: text,
    }
  }

  const listado = promociones
    .map((promo) => `• ${promo.titulo} — ${promo.detalle} (vigente hasta ${promo.vigenteHasta})`)
    .join('\n')
  return {
    ok: true,
    modelResult: { ok: true, fecha: today, promociones, nota: note },
    publicSummary: `${listado}\n${note}`,
    promotionsShown: true,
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

function formatDistance(value: number): string {
  return value < 10 ? value.toFixed(1) : String(Math.round(value))
}

async function consultarDistanciasSedes(
  context: BotToolContext,
  rawArgs: unknown,
  options: DistanceOptions
): Promise<ToolExecutionResult> {
  const rawAddress =
    isPlainObject(rawArgs) && typeof rawArgs.direccion === 'string'
      ? rawArgs.direccion.trim().slice(0, 200)
      : ''
  if (!rawAddress) {
    const text = 'Necesito la dirección, barrio o referencia del cliente para calcular la sede más cercana.'
    return { ok: false, modelResult: { ok: false, error: text }, publicSummary: text }
  }

  const calculation = await calculateDistancesToBranches(
    { address: rawAddress, branches: context.catalog.branches },
    options
  )
  if (!calculation.ok) {
    const text =
      calculation.reason === 'geocoding_failed'
        ? 'No pude ubicar esa dirección. Pide una dirección o referencia más específica (calle y sector) o sugiere consultar en recepción.'
        : 'No hay ubicaciones configuradas para las sedes.'
    return { ok: false, modelResult: { ok: false, error: text }, publicSummary: text }
  }

  const lines = calculation.branches.map(
    (item) =>
      `• ${item.branchName} — ${formatDistance(item.distanceKm)} km${
        item.durationMin !== null ? ` (aprox. ${item.durationMin} min en auto)` : ' (aprox. en línea recta)'
      }`
  )
  const displayAddress = /https?:\/\//i.test(rawAddress) ? 'la ubicación compartida' : `"${rawAddress}"`
  const header = calculation.client.approximate
    ? `Sedes más cercanas a ${displayAddress} (ubicación aproximada):`
    : `Sedes más cercanas a ${displayAddress}:`
  const nearest = calculation.branches[0]
  const note = calculation.routingApproximate
    ? 'Distancias aproximadas en línea recta; no se pudo calcular ruta en auto.'
    : 'Distancias y tiempos aproximados en auto (OpenStreetMap/OSRM).'
  const publicSummary = `${header}\n${lines.join('\n')}\nLa más cercana es ${nearest.branchName}.\n${note}`
  return {
    ok: true,
    modelResult: {
      ok: true,
      direccionCliente: calculation.client.label,
      ubicacionAproximada: calculation.client.approximate,
      sedes: calculation.branches.map((item) => ({
        nombre: item.branchName,
        direccion: item.address,
        enlaceMapa:
          context.catalog.branches.find((branch) => branch.id === item.branchId)?.mapUrl ?? null,
        distanciaKm: item.distanceKm,
        tiempoAproxMin: item.durationMin,
        esMasCercana: item.isNearest,
      })),
      nota: 'Datos aproximados de distancia y tiempo. Redacta una respuesta natural, cercana y conversacional en español recomendando la sede más cercana según estos datos; comparte también el enlace de mapa de la sede recomendada tal como viene en enlaceMapa. No menciones coordenadas ni servicios técnicos ni copies esta estructura. No inventes distancias, tiempos ni enlaces.',
    },
    publicSummary,
  }
}

function readOptionalBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'boolean') throw new ToolArgumentError(`El campo ${key} debe ser booleano`)
  return value
}

function readStringArray(args: Record<string, unknown>, key: string): string[] {
  const value = args[key]
  if (value === undefined || value === null) return []
  if (typeof value === 'string') return [value]
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new ToolArgumentError(`El campo ${key} debe ser una lista de texto`)
  }
  return value.map((item) => String(item).trim()).filter(Boolean)
}

async function executeAdminSettingsChange(
  context: BotToolContext,
  mutate: (settings: ChatbotSettings, catalog: OfficialCatalog) => AdminSettingsMutationResult
): Promise<ToolExecutionResult> {
  if (!context.isAdminPhone) {
    const text = 'No tienes permiso para modificar la configuración del gimnasio.'
    return { ok: false, modelResult: { ok: false, error: text }, publicSummary: text }
  }
  try {
    const db = getChatbotDb()
    const row = await db.chatbotSettings.findUnique({ where: { tenantId: context.tenantId } })
    let current: ChatbotSettings = { branches: [], humanNotifyPhones: [] }
    if (row) {
      const parsed = validateChatbotSettings({
        branches: row.branches,
        humanNotifyPhones: row.humanNotifyPhones ?? undefined,
      })
      if (!parsed.ok) {
        const text = 'La configuración actual del chatbot es inválida; no se hicieron cambios.'
        return { ok: false, modelResult: { ok: false, error: text }, publicSummary: text }
      }
      current = parsed.value
    }
    const result = mutate(current, context.catalog)
    if (!result.ok) {
      return { ok: false, modelResult: { ok: false, error: result.error }, publicSummary: result.error }
    }
    if (row) {
      const updated = await db.chatbotSettings.updateMany({
        where: { tenantId: context.tenantId, version: row.version },
        data: {
          branches: result.settings.branches,
          humanNotifyPhones: result.settings.humanNotifyPhones,
          version: { increment: 1 },
          updatedBy: 'WHATSAPP_ADMIN',
          updatedAt: context.now,
        },
      })
      if (updated.count === 0) {
        const text = 'La configuración cambió mientras se guardaba. Intenta de nuevo.'
        return { ok: false, modelResult: { ok: false, error: text }, publicSummary: text }
      }
    } else {
      await db.chatbotSettings.create({
        data: {
          tenantId: context.tenantId,
          branches: result.settings.branches,
          humanNotifyPhones: result.settings.humanNotifyPhones,
          version: 1,
          updatedBy: 'WHATSAPP_ADMIN',
          updatedAt: context.now,
        },
      })
    }
    return {
      ok: true,
      modelResult: { ok: true, mensaje: result.summary, cambios: result.details },
      publicSummary: result.summary,
    }
  } catch (error) {
    const text = `No se pudo guardar el cambio de configuración: ${(error as Error).message}`
    return { ok: false, modelResult: { ok: false, error: text }, publicSummary: text }
  }
}

/**
 * Ejecuta una herramienta con autoridad server-side.
 * Los argumentos del modelo solo pueden elegir sede/fecha/dirección; nunca tenant, cliente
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
        return consultarPromociones(context)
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
          handoffReason: 'ia: solicitud de privacidad',
        }
      case 'derivar_humano': {
        const motivo = readOptionalString(args, 'motivo')
        return {
          ok: true,
          directReply: HUMAN_REPLY,
          handoff: true,
          controlMode: 'HUMAN',
          handoffReason: motivo ? `ia: ${motivo}` : 'ia: solicitó atención humana',
        }
      }
      case 'iniciar_inscripcion': {
        const result = buildEnrollmentStart({
          catalog: context.catalog,
          sede: readOptionalString(args, 'sede'),
          plan: readOptionalString(args, 'plan'),
          nombres: readOptionalString(args, 'nombres'),
          apellidos: readOptionalString(args, 'apellidos'),
        })
        if (result.kind === 'blocked') {
          return {
            ok: true,
            directReply: result.reply,
            handoff: true,
            controlMode: 'HUMAN',
            handoffReason: result.handoffReason,
            handoffSummary: result.handoffSummary,
          }
        }
        if (result.kind === 'no_plans') {
          return {
            ok: true,
            directReply: result.reply,
            handoff: true,
            controlMode: 'HUMAN',
            handoffReason: result.reply,
          }
        }
        return {
          ok: true,
          directReply: result.reply,
          enrollmentStart: result.start,
        }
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

/** Ejecutor usado por la IA: las herramientas con red (distancias) se esperan de forma asíncrona. */
export async function executeBotToolAsync(
  name: string,
  rawArgs: unknown,
  context: BotToolContext,
  options: DistanceOptions = {}
): Promise<ToolExecutionResult> {
  if (name === 'calcular_distancia_sedes') {
    return consultarDistanciasSedes(context, rawArgs, options)
  }
  if (name === 'admin_actualizar_horario_semanal' || name === 'admin_registrar_excepcion_horario' || name === 'admin_gestionar_promocion') {
    try {
      const args = isPlainObject(rawArgs) ? rawArgs : {}
      if (name === 'admin_actualizar_horario_semanal') {
        const sede = readOptionalString(args, 'sede') ?? ''
        const dias = readStringArray(args, 'dias')
        const abierto = readOptionalBoolean(args, 'abierto')
        if (abierto === undefined) throw new ToolArgumentError('Indica si el día abre o cierra (abierto=true/false).')
        return await executeAdminSettingsChange(context, (settings, catalog) =>
          applyAdminWeeklySchedule({
            settings,
            catalog,
            sede,
            dias,
            abierto,
            horario: readOptionalString(args, 'horario') ?? null,
          })
        )
      }
      if (name === 'admin_registrar_excepcion_horario') {
        const sede = readOptionalString(args, 'sede') ?? ''
        const fechas = readStringArray(args, 'fechas')
        const cerrado = readOptionalBoolean(args, 'cerrado')
        if (cerrado === undefined) throw new ToolArgumentError('Indica si es cierre total (cerrado=true/false).')
        return await executeAdminSettingsChange(context, (settings, catalog) =>
          applyAdminScheduleException({
            settings,
            catalog,
            sede,
            fechas,
            cerrado,
            horario: readOptionalString(args, 'horario') ?? null,
            nota: readOptionalString(args, 'nota') ?? null,
          })
        )
      }
      const accionRaw = readOptionalString(args, 'accion')
      const accion = accionRaw === 'actualizar' || accionRaw === 'desactivar' ? accionRaw : 'crear'
      const sede = readOptionalString(args, 'sede') ?? ''
      const titulo = readOptionalString(args, 'titulo') ?? ''
      return await executeAdminSettingsChange(context, (settings, catalog) =>
        applyAdminPromotion({
          settings,
          catalog,
          accion,
          sede,
          titulo,
          descripcion: readOptionalString(args, 'descripcion') ?? null,
          fechaInicio: readOptionalString(args, 'fechaInicio') ?? null,
          fechaFin: readOptionalString(args, 'fechaFin') ?? null,
          activa: readOptionalBoolean(args, 'activa') ?? null,
        })
      )
    } catch (error) {
      const message = error instanceof ToolArgumentError ? error.message : 'No se pudo aplicar el cambio de configuración.'
      return { ok: false, modelResult: { ok: false, error: message }, publicSummary: message }
    }
  }
  if (name === 'editar_privacidad') {
    if (context.privacyConsentStatus !== 'ACCEPTED' || !context.requestPrivacyEditLink) {
      return {
        ok: true,
        directReply: PRIVACY_EDIT_NOT_ACCEPTED_REPLY,
        handoff: true,
        controlMode: 'HUMAN',
        handoffReason: 'ia: edición de privacidad sin aviso aceptado',
      }
    }
    try {
      const link = await context.requestPrivacyEditLink()
      if (link.ok) {
        return { ok: true, directReply: link.message }
      }
      return {
        ok: true,
        directReply: PRIVACY_EDIT_LINK_FAILED_REPLY,
        handoff: true,
        controlMode: 'HUMAN',
        handoffReason: `ia: enlace de edición de privacidad falló (${link.reason})`,
      }
    } catch {
      return {
        ok: true,
        directReply: PRIVACY_EDIT_LINK_FAILED_REPLY,
        handoff: true,
        controlMode: 'HUMAN',
        handoffReason: 'ia: error generando enlace de edición de privacidad',
      }
    }
  }
  return executeBotTool(name, rawArgs, context)
}
