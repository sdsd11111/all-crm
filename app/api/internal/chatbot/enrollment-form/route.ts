import { prisma } from '@/lib/prisma'
import { Prisma as ChatbotPrisma } from '@/lib/generated/chatbot-client'
import { authenticateChatbotRequest } from '@/lib/chatbot/auth'
import { getChatbotDb } from '@/lib/chatbot/db'
import { buildOfficialCatalog } from '@/lib/chatbot/catalog'
import { CHATBOT_POLICY } from '@/lib/chatbot/config'
import { isCouplePlanName } from '@/lib/couple-plan'
import { ChatbotHttpError } from '@/lib/chatbot/errors'
import { chatbotErrorResponse, chatbotJson } from '@/lib/chatbot/http'
import {
  ENROLLMENT_HISTORY_LABEL,
  enrollmentPaymentLabel,
  isAhoritaBankName,
  matchEnrollmentBank,
  parseEnrollmentFlowPayment,
  processEnrollmentFlowResponse,
} from '@/lib/chatbot/enrollment'
import {
  ENROLLMENT_FORM_TOKEN_PATTERN,
  buildEnrollmentFormPrefill,
  buildEnrollmentWhatsAppReturnUrl,
  hashEnrollmentFormToken,
  sanitizeEnrollmentFormData,
  sendEnrollmentFormFollowup,
} from '@/lib/chatbot/enrollment-form'
import { buildEnrollmentPaymentCta } from '@/lib/chatbot/interactive'
import { isCedulaTakenByOther, syncEnrollmentCustomer } from '@/lib/chatbot/enrollment-sync'
import { notifyHumanHandoff } from '@/lib/chatbot/human-notify'
import { logChatbotIncident } from '@/lib/chatbot/incidents'
import {
  resolveNotifyRecipients,
  validateChatbotSettings,
  type NotifyRecipient,
} from '@/lib/chatbot/settings'

export const dynamic = 'force-dynamic'

type ChatbotDb = ReturnType<typeof getChatbotDb>
type FormProcessedResult = Exclude<
  Awaited<ReturnType<typeof processEnrollmentFlowResponse>>,
  { kind: 'invalid' | 'help' }
>

async function loadRecordTenant(tenantId: string) {
  const tenant = await prisma.tenant.findFirst({
    where: { id: tenantId, isActive: true },
    select: { id: true, name: true, slug: true, currency: true, whatsappPhone: true },
  })
  if (!tenant) throw new ChatbotHttpError(404, 'Enlace de pre-inscripción inválido o no disponible')
  return tenant
}

async function loadCatalog(tenantId: string, currency: string) {
  const [branches, plans] = await Promise.all([
    prisma.branch.findMany({
      where: { tenantId, isActive: true },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        name: true,
        code: true,
        isMain: true,
        isActive: true,
        address: true,
        phone: true,
        latitude: true,
        longitude: true,
        mapUrl: true,
      },
    }),
    prisma.membershipPlan.findMany({
      where: { tenantId, isActive: true },
      orderBy: { price: 'asc' },
      select: {
        id: true,
        name: true,
        price: true,
        durationDays: true,
        isActive: true,
        branchId: true,
      },
    }),
  ])
  return buildOfficialCatalog(plans, branches, currency || 'USD')
}

async function loadNotifyRecipients(
  db: ChatbotDb,
  tenantId: string,
  branchId?: string | null
): Promise<NotifyRecipient[]> {
  const row = await db.chatbotSettings
    .findUnique({
      where: { tenantId },
      select: { branches: true, humanNotifyPhones: true },
    })
    .catch(() => null)
  if (!row) return []
  const parsed = validateChatbotSettings({
    branches: row.branches,
    humanNotifyPhones: row.humanNotifyPhones ?? undefined,
  })
  return parsed.ok ? resolveNotifyRecipients(parsed.value, branchId) : []
}

function buildFormSubmittedSummary(
  data: Record<string, string>,
  catalog: Awaited<ReturnType<typeof loadCatalog>>
): string {
  const branch = catalog.branches.find((item) => item.id === data.sede)
  const plan =
    branch?.plans.find((item) => item.id === data.plan) ??
    catalog.branches.flatMap((item) => item.plans).find((item) => item.id === data.plan)
  const payment = parseEnrollmentFlowPayment(data.pago)
  const bank =
    payment === 'TRANSFER'
      ? matchEnrollmentBank(data.banco, branch ? `${branch.name} ${branch.code}` : null)
      : null
  const lines = [
    `• Nombre: ${[data.nombres, data.apellidos].filter(Boolean).join(' ') || '—'}`,
    `• Cédula: ${data.cedula || '—'}`,
  ]
  if (data.partner_nombres || data.partner_apellidos || data.partner_cedula) {
    lines.push(
      `• Persona 2: ${[data.partner_nombres, data.partner_apellidos].filter(Boolean).join(' ') || '—'}` +
        ` — Cédula: ${data.partner_cedula || '—'}`
    )
  }
  lines.push(`• Sede: ${branch?.name || data.sede || '—'}`)
  lines.push(
    `• Plan: ${plan?.name || data.plan || '—'}${plan ? ` (USD ${plan.price})` : ''}`
  )
  lines.push(
    `• Pago: ${payment ? enrollmentPaymentLabel(payment) : data.pago || '—'}` +
      (payment === 'TRANSFER' && (bank?.name || data.banco)
        ? ` · Banco: ${bank?.name || data.banco}`
        : '')
  )
  return lines.join('\n')
}

async function applyFormOutcome(input: {
  db: ChatbotDb
  link: {
    id: string
    tenantId: string
    instanceName: string
    conversationKey: string
    remoteJid: string
    phone: string
  }
  tenantName: string
  branchId: string | null
  branchName: string
  submittedSummary: string
  processed: FormProcessedResult
}): Promise<void> {
  const { db, link, tenantName, branchId, branchName, submittedSummary, processed } = input
  const now = new Date()
  const reply = processed.reply
  // Efectivo en caja/recepción y derivaciones pasan a atención humana con todos los datos.
  const handoff = processed.kind === 'handoff' || processed.kind === 'registered'

  // Conserva la continuación en el historial de la conversación (sin datos sensibles nuevos).
  const conversationWhere = {
    tenantId_instanceName_conversationKey: {
      tenantId: link.tenantId,
      instanceName: link.instanceName,
      conversationKey: link.conversationKey,
    },
  }
  try {
    const conversation = await db.chatbotConversation.findUnique({
      where: conversationWhere,
      select: { history: true },
    })
    if (conversation) {
      const history = Array.isArray(conversation.history)
        ? (conversation.history as Array<{ role: string; content: string }>)
        : []
      const nextHistory = [
        ...history,
        { role: 'user', content: ENROLLMENT_HISTORY_LABEL },
        { role: 'assistant', content: reply },
      ].slice(-12) as ChatbotPrisma.InputJsonValue
      await db.chatbotConversation.update({
        where: conversationWhere,
        data: {
          history: nextHistory,
          ...(handoff
            ? {
                controlMode: 'HUMAN',
                expiresAt: new Date(now.getTime() + CHATBOT_POLICY.humanControlMs),
              }
            : {}),
        },
      })
    }
  } catch (error) {
    console.error('No se pudo actualizar la conversación tras el formulario:', (error as Error).message)
  }

  // Envía al chat el mensaje que sigue (datos bancarios si es transferencia o confirmación).
  // En transferencia con Banco de Loja adjunta el botón nativo de pago con el link fijo de Ahorita.
  await sendEnrollmentFormFollowup({
    link,
    text: reply,
    ...(processed.kind === 'continue' && isAhoritaBankName(processed.bankName)
      ? { interactive: buildEnrollmentPaymentCta(reply) }
      : {}),
  }).catch((error) => {
    console.error('No se pudo enviar la continuación de la pre-inscripción:', (error as Error).message)
  })

  if (processed.kind === 'handoff') {
    await logChatbotIncident(
      {
        tenantId: link.tenantId,
        instanceName: link.instanceName,
        conversationKey: link.conversationKey,
        remoteJid: link.remoteJid,
        kind: 'HANDOFF_HUMAN',
        reason: processed.incidentReason,
        summary: `Pre-inscripción desde formulario web derivada a recepción. ${processed.handoffReason}`,
        details: {
          handoffMode: 'HUMAN',
          handoffReason: processed.handoffReason,
          finalReply: reply,
          source: 'enrollment_form',
        },
      },
      db,
      now
    )
  }

  if (processed.kind === 'registered' || processed.kind === 'handoff') {
    const recipients = await loadNotifyRecipients(db, link.tenantId, branchId)
    const phones = recipients.map((recipient) => recipient.phone)
    const recipientNames: Record<string, string | null> = {}
    for (const recipient of recipients) recipientNames[recipient.phone] = recipient.name
    if (phones.length > 0) {
      const customer = await prisma.customer
        .findFirst({
          where: { tenantId: link.tenantId, phone: link.phone },
          select: { name: true },
        })
        .catch(() => null)
      const fullSummary =
        processed.kind === 'handoff'
          ? [processed.handoffSummary.replace('desde el bot', 'desde el formulario web'), '', 'Datos del formulario:', submittedSummary]
              .filter(Boolean)
              .join('\n')
          : processed.handoffSummary.replace('desde el bot', 'desde el formulario web')
      await notifyHumanHandoff({
        tenantId: link.tenantId,
        instanceName: link.instanceName,
        conversationKey: link.conversationKey,
        customerName: customer?.name ?? null,
        customerPhone: link.phone,
        tenantName,
        branchId,
        branchName,
        mode: processed.kind === 'registered' ? 'ENROLLMENT' : 'HUMAN',
        summary: fullSummary,
        phones,
        recipientNames,
        idempotencySeed: `chatbot-enrollment-form:${link.id}`,
        env: process.env,
      }).catch((error) => {
        console.error('No se pudo avisar a recepción desde el formulario:', (error as Error).message)
      })
    }
  }
}

export async function GET(req: Request) {
  try {
    await authenticateChatbotRequest(req)
    const token = new URL(req.url).searchParams.get('t')?.trim() || ''
    if (!ENROLLMENT_FORM_TOKEN_PATTERN.test(token)) {
      throw new ChatbotHttpError(400, 'Enlace de pre-inscripción inválido')
    }

    const db = getChatbotDb()
    const link = await db.chatbotEnrollmentFormLink.findUnique({
      where: { tokenHash: hashEnrollmentFormToken(token) },
    })
    if (!link) throw new ChatbotHttpError(404, 'Enlace de pre-inscripción inválido o no disponible')

    const tenant = await loadRecordTenant(link.tenantId)
    const returnUrl = buildEnrollmentWhatsAppReturnUrl(tenant.slug, tenant.whatsappPhone)

    if (link.status === 'SUBMITTED') {
      return chatbotJson({
        success: true,
        status: 'SUBMITTED',
        tenantName: tenant.name,
        returnUrl,
      })
    }
    if (link.status !== 'OPEN' || link.expiresAt.getTime() <= Date.now()) {
      throw new ChatbotHttpError(
        404,
        'El enlace de pre-inscripción expiró. Escríbenos en WhatsApp para recibir uno nuevo.'
      )
    }

    const draft = await db.chatbotEnrollmentDraft.findUnique({
      where: {
        tenantId_conversationKey: {
          tenantId: link.tenantId,
          conversationKey: link.conversationKey,
        },
      },
    })
    if (!draft) {
      throw new ChatbotHttpError(
        404,
        'La pre-inscripción ya no está activa. Escribe "quiero inscribirme" en WhatsApp para empezar de nuevo.'
      )
    }

    const catalog = await loadCatalog(tenant.id, tenant.currency)
    return chatbotJson({
      success: true,
      status: 'OPEN',
      tenantName: tenant.name,
      currency: catalog.currency,
      returnUrl,
      prefill: buildEnrollmentFormPrefill(draft),
      branches: catalog.branches.map((branch) => ({
        id: branch.id,
        name: branch.name,
        plans: branch.plans.map((plan) => ({
          id: plan.id,
          name: plan.name,
          price: plan.price,
          durationDays: plan.durationDays,
          isCouple: isCouplePlanName(plan.name),
        })),
      })),
    })
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}

export async function POST(req: Request) {
  try {
    await authenticateChatbotRequest(req)
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ChatbotHttpError(400, 'Solicitud inválida')
    }
    const input = body as Record<string, unknown>
    const token = typeof input.token === 'string' ? input.token.trim() : ''
    if (!ENROLLMENT_FORM_TOKEN_PATTERN.test(token)) {
      throw new ChatbotHttpError(400, 'Enlace de pre-inscripción inválido')
    }
    const data = sanitizeEnrollmentFormData(input.data)
    if (!data) throw new ChatbotHttpError(400, 'Datos del formulario inválidos')

    const db = getChatbotDb()
    const link = await db.chatbotEnrollmentFormLink.findUnique({
      where: { tokenHash: hashEnrollmentFormToken(token) },
    })
    if (!link) throw new ChatbotHttpError(404, 'Enlace de pre-inscripción inválido o no disponible')

    const tenant = await loadRecordTenant(link.tenantId)
    const returnUrl = buildEnrollmentWhatsAppReturnUrl(tenant.slug, tenant.whatsappPhone)

    if (link.status !== 'OPEN' || link.expiresAt.getTime() <= Date.now()) {
      throw new ChatbotHttpError(
        409,
        'Este formulario ya no está activo. Vuelve a WhatsApp y escribe "quiero inscribirme" para recibir uno nuevo.'
      )
    }

    const draft = await db.chatbotEnrollmentDraft.findUnique({
      where: {
        tenantId_conversationKey: {
          tenantId: link.tenantId,
          conversationKey: link.conversationKey,
        },
      },
    })
    if (!draft) {
      throw new ChatbotHttpError(
        409,
        'La pre-inscripción ya no está activa. Escribe "quiero inscribirme" en WhatsApp para empezar de nuevo.'
      )
    }

    // Un solo envío por enlace: se marca como enviado antes de procesar y se revierte si hay error de validación.
    const claimed = await db.chatbotEnrollmentFormLink.updateMany({
      where: { id: link.id, status: 'OPEN' },
      data: { status: 'SUBMITTED', submittedAt: new Date() },
    })
    if (claimed.count === 0) {
      throw new ChatbotHttpError(409, 'Este formulario ya fue enviado. Vuelve a WhatsApp para continuar.')
    }

    try {
      const catalog = await loadCatalog(tenant.id, tenant.currency)
      const processed = await processEnrollmentFlowResponse({
        db,
        tenantId: link.tenantId,
        instanceName: link.instanceName,
        conversationKey: link.conversationKey,
        phone: link.phone,
        data,
        catalog,
        isCedulaTakenByOther: (cedula) => isCedulaTakenByOther(link.tenantId, link.phone, cedula),
        syncCustomer: syncEnrollmentCustomer,
      })

      if (processed.kind === 'invalid' || processed.kind === 'help') {
        await db.chatbotEnrollmentFormLink.updateMany({
          where: { id: link.id, status: 'SUBMITTED' },
          data: { status: 'OPEN', submittedAt: null },
        })
        return chatbotJson({
          success: true,
          result: 'invalid',
          reply: processed.kind === 'invalid' ? processed.reply : processed.prompt,
          returnUrl,
        })
      }

      const formBranch =
        catalog.branches.find((branch) => branch.id === data.sede) ??
        catalog.branches.find((branch) => branch.isMain) ??
        catalog.branches[0] ??
        null
      const branchName = formBranch
        ? `${formBranch.name}${formBranch.isMain && !/matriz/i.test(formBranch.name) ? ' (Matriz)' : ''}`
        : 'Centro (Matriz)'
      await applyFormOutcome({
        db,
        link,
        tenantName: tenant.name,
        branchId: formBranch?.id ?? null,
        branchName,
        submittedSummary: buildFormSubmittedSummary(data, catalog),
        processed,
      })

      return chatbotJson({
        success: true,
        result: processed.kind,
        reply: processed.reply,
        returnUrl,
      })
    } catch (error) {
      await db.chatbotEnrollmentFormLink
        .updateMany({
          where: { id: link.id, status: 'SUBMITTED' },
          data: { status: 'OPEN', submittedAt: null },
        })
        .catch(() => null)
      throw error
    }
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}
