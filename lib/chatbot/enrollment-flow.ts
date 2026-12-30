import type { OfficialCatalog } from './catalog'
import { isCouplePlanName } from '../couple-plan'

export const ENROLLMENT_FLOW_SCREEN = 'PREINSCRIPCION'
export const ENROLLMENT_FLOW_MARKER_PREFIX = '__chatbot_enrollment_flow__:'
const DEFAULT_ZERNIO_API_V2_URL = 'https://api.zernio.com/v2'

/** Datos que devuelve el formulario nativo (WhatsApp Flow) al enviarse. */
export type EnrollmentFlowResponseData = Record<string, unknown>

export function encodeEnrollmentFlowMarker(data: EnrollmentFlowResponseData): string {
  return ENROLLMENT_FLOW_MARKER_PREFIX + Buffer.from(JSON.stringify(data), 'utf8').toString('base64url')
}

export function isEnrollmentFlowMarker(text: string): boolean {
  return typeof text === 'string' && text.startsWith(ENROLLMENT_FLOW_MARKER_PREFIX)
}

export function decodeEnrollmentFlowMarker(text: string): EnrollmentFlowResponseData | null {
  if (!isEnrollmentFlowMarker(text)) return null
  try {
    const parsed = JSON.parse(
      Buffer.from(text.slice(ENROLLMENT_FLOW_MARKER_PREFIX.length), 'base64url').toString('utf8')
    )
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as EnrollmentFlowResponseData)
      : null
  } catch {
    return null
  }
}

function flowExpression(expr: string): string {
  // Las expresiones dinámicas de Flow JSON van entre backticks: `${form.campo} == 'x'`.
  return '`' + expr + '`'
}

/**
 * Arma el JSON del formulario nativo (WhatsApp Flow) con los datos oficiales del catálogo.
 * El servidor vuelve a validar todo al recibir la respuesta (nunca confía solo en el formulario).
 */
export function buildEnrollmentFlowJson(catalog: OfficialCatalog): Record<string, unknown> {
  const branches = catalog.branches.filter((branch) => branch?.id && branch?.name)
  const planOptions = branches.flatMap((branch) =>
    branch.plans.map((plan) => ({
      id: plan.id,
      title: `${branch.name} · ${plan.name} — $${plan.price}`,
    }))
  )
  const couplePlanIds = branches.flatMap((branch) =>
    branch.plans.filter((plan) => isCouplePlanName(plan.name)).map((plan) => plan.id)
  )

  const children: Array<Record<string, unknown>> = [
    {
      type: 'TextHeading',
      text: '📝 Pre-inscripción Titanus Gym',
    },
    {
      type: 'TextBody',
      text: 'Completa tus datos y toca Enviar. Recepción te contactará por este WhatsApp para confirmar el pago y activar tu plan.',
    },
    {
      type: 'Dropdown',
      name: 'sede',
      label: 'Sede',
      required: true,
      'data-source': branches.map((branch) => ({ id: branch.id, title: branch.name })),
    },
    {
      type: 'Dropdown',
      name: 'plan',
      label: 'Plan',
      required: true,
      'data-source': planOptions,
    },
    {
      type: 'TextInput',
      name: 'nombres',
      label: 'Nombres completos (2 nombres)',
      'input-type': 'text',
      required: true,
      'helper-text': 'Ejemplo: Juan Carlos',
    },
    {
      type: 'TextInput',
      name: 'apellidos',
      label: 'Apellidos completos (2 apellidos)',
      'input-type': 'text',
      required: true,
      'helper-text': 'Ejemplo: Pérez Gómez',
    },
    {
      type: 'TextInput',
      name: 'cedula',
      label: 'Cédula (10 dígitos)',
      'input-type': 'number',
      required: true,
      'min-chars': 10,
      'max-chars': 10,
      'helper-text': 'Solo números, sin espacios',
    },
    {
      type: 'RadioButtonsGroup',
      name: 'pago',
      label: 'Forma de pago',
      required: true,
      'data-source': [
        { id: 'CASH', title: 'Efectivo en caja' },
        { id: 'TRANSFER', title: 'Transferencia' },
      ],
    },
    {
      type: 'Dropdown',
      name: 'banco',
      label: 'Banco para la transferencia',
      required: false,
      'data-source': [
        { id: 'loja', title: 'Banco de Loja' },
        { id: 'pichincha', title: 'Banco de Pichincha' },
      ],
      visible: flowExpression(`${'${form.pago}'} == 'TRANSFER'`),
    },
  ]

  const coupleConditionParts = couplePlanIds.map((id) => `${'${form.plan}'} == '${id}'`)
  if (coupleConditionParts.length > 0) {
    const coupleVisible = flowExpression(coupleConditionParts.join(' || '))
    children.push(
      {
        type: 'TextSubheading',
        text: 'Segunda persona (solo si el plan es de pareja)',
        visible: coupleVisible,
      },
      {
        type: 'TextInput',
        name: 'partner_nombres',
        label: 'Nombres de la segunda persona (2 nombres)',
        'input-type': 'text',
        required: false,
        visible: coupleVisible,
      },
      {
        type: 'TextInput',
        name: 'partner_apellidos',
        label: 'Apellidos de la segunda persona (2 apellidos)',
        'input-type': 'text',
        required: false,
        visible: coupleVisible,
      },
      {
        type: 'TextInput',
        name: 'partner_cedula',
        label: 'Cédula de la segunda persona (10 dígitos)',
        'input-type': 'number',
        required: false,
        'min-chars': 10,
        'max-chars': 10,
        visible: coupleVisible,
      }
    )
  }

  children.push({
    type: 'Footer',
    label: 'Enviar pre-inscripción',
    'on-click-action': {
      name: 'complete',
      payload: {
        sede: '${form.sede}',
        plan: '${form.plan}',
        nombres: '${form.nombres}',
        apellidos: '${form.apellidos}',
        cedula: '${form.cedula}',
        pago: '${form.pago}',
        banco: '${form.banco}',
        ...(coupleConditionParts.length > 0
          ? {
              partner_nombres: '${form.partner_nombres}',
              partner_apellidos: '${form.partner_apellidos}',
              partner_cedula: '${form.partner_cedula}',
            }
          : {}),
      },
    },
  })

  return {
    version: '6.0',
    screens: [
      {
        id: ENROLLMENT_FLOW_SCREEN,
        title: 'Pre-inscripción',
        terminal: true,
        success: true,
        sensitive: coupleConditionParts.length > 0 ? ['cedula', 'partner_cedula'] : ['cedula'],
        layout: {
          type: 'SingleColumnLayout',
          children,
        },
      },
    ],
  }
}

export function getEnrollmentFlowConfig(env: Record<string, string | undefined> = process.env): {
  flowId: string
  screen: string
  apiKey: string
  v2BaseUrl: string
} | null {
  const flowId = (env.ZERNIO_ENROLLMENT_FLOW_ID || '').trim()
  const apiKey = (env.ZERNIO_API_KEY || '').trim()
  if (!flowId || !apiKey) return null
  return {
    flowId,
    screen: (env.ZERNIO_ENROLLMENT_FLOW_SCREEN || ENROLLMENT_FLOW_SCREEN).trim() || ENROLLMENT_FLOW_SCREEN,
    apiKey,
    v2BaseUrl: (env.ZERNIO_API_V2_URL || DEFAULT_ZERNIO_API_V2_URL).trim().replace(/\/$/, ''),
  }
}

export const ENROLLMENT_FLOW_BODY =
  '📝 Completa tu pre-inscripción en este formulario rápido y toca Enviar.'
export const ENROLLMENT_FLOW_CTA = 'Llenar formulario'

export type EnrollmentFlowSendResult = {
  ok: boolean
  messageId?: string
  error?: string
  uncertain?: boolean
}

export async function sendEnrollmentFlowMessage(input: {
  conversationId: string
  body?: string
  cta?: string
  env?: Record<string, string | undefined>
  fetchImpl?: typeof fetch
}): Promise<EnrollmentFlowSendResult> {
  const env = input.env ?? process.env
  const config = getEnrollmentFlowConfig(env)
  if (!config) return { ok: false, error: 'Flow de pre-inscripción no configurado' }
  const conversationId = input.conversationId.trim()
  if (!conversationId) return { ok: false, error: 'Conversación de Zernio requerida' }
  const fetchImpl = input.fetchImpl ?? fetch
  try {
    const response = await fetchImpl(`${config.v2BaseUrl}/messages`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `enrollment-flow:${conversationId}:${Date.now()}`,
      },
      body: JSON.stringify({
        conversationId,
        flow: {
          flowId: config.flowId,
          cta: input.cta || ENROLLMENT_FLOW_CTA,
          action: 'navigate',
          actionPayload: { screen: config.screen },
          body: input.body || ENROLLMENT_FLOW_BODY,
        },
      }),
    })
    const data = (await response.json().catch(() => null)) as {
      messageId?: unknown
      id?: unknown
      error?: unknown
    } | null
    if (!response.ok) {
      return {
        ok: false,
        error:
          typeof data?.error === 'string'
            ? `Zernio v2 respondió ${response.status}: ${data.error}`
            : `Zernio v2 respondió ${response.status}`,
      }
    }
    const messageId =
      typeof data?.messageId === 'string'
        ? data.messageId
        : typeof data?.id === 'string'
          ? data.id
          : undefined
    return { ok: true, messageId }
  } catch (error) {
    return { ok: false, error: (error as Error).message, uncertain: true }
  }
}
