import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canManageConfiguration } from '@/lib/permissions'
import { recordAudit } from '@/lib/audit'

// POST /api/club/setup-webhook: Registra el webhook de fidelización en Evolution API para el tenant
export async function POST(req: Request) {
  try {
    const { tenantId, role, staffId } = await getTenantFromRequest(req)
    if (!canManageConfiguration(role)) {
      return NextResponse.json(
        { error: 'No autorizado: solo el administrador puede configurar el webhook' },
        { status: 403 }
      )
    }
    const body = await req.json().catch(() => ({}))
    const { webhookUrl } = body

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
    })

    const EVOLUTION_API_URL =
      tenant?.evolutionApiUrl ||
      process.env.EVOLUTION_API_URL ||
      'http://178.238.238.158:8080'
    const EVOLUTION_API_KEY =
      tenant?.evolutionApiKey ||
      process.env.EVOLUTION_API_KEY ||
      ''
    const EVOLUTION_INSTANCE =
      tenant?.evolutionInstanceName ||
      process.env.EVOLUTION_INSTANCE_NAME ||
      'gym_bot'

    const targetWebhookUrl =
      webhookUrl ||
      `${process.env.NEXT_PUBLIC_APP_URL || 'https://allcrm.178.238.238.158.sslip.io'}/api/club/webhook/whatsapp`

    const response = await fetch(
      `${EVOLUTION_API_URL}/webhook/set/${EVOLUTION_INSTANCE}`,
      {
        method: 'POST',
        headers: {
          apikey: EVOLUTION_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          url: targetWebhookUrl,
          enabled: true,
          events: ['MESSAGES_UPSERT'],
          webhook_by_events: false,
        }),
      }
    )

    const result = await response.json().catch(() => null)

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      action: 'WEBHOOK_SETUP',
      entityType: 'Tenant',
      entityId: tenantId,
      metadata: { success: response.ok },
    })

    return NextResponse.json({
      success: response.ok,
      webhookUrl: targetWebhookUrl,
      evolutionInstance: EVOLUTION_INSTANCE,
      evolutionResponse: result,
    })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
