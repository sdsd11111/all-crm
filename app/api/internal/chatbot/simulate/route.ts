import { prisma } from '@/lib/prisma'
import { authenticateChatbotRequest } from '@/lib/chatbot/auth'
import { CHATBOT_POLICY } from '@/lib/chatbot/config'
import { buildOfficialCatalog } from '@/lib/chatbot/catalog'
import { getChatbotDb } from '@/lib/chatbot/db'
import { ChatbotHttpError } from '@/lib/chatbot/errors'
import { chatbotErrorResponse, chatbotJson } from '@/lib/chatbot/http'
import { DEFAULT_CHATBOT_SETTINGS, validateChatbotSettings } from '@/lib/chatbot/settings'
import { runDemoSimulator } from '@/lib/chatbot/simulator'

export const dynamic = 'force-dynamic'

// POST /api/internal/chatbot/simulate
// Simulación en seco: no envía WhatsApp, no crea socio y no guarda memoria comercial.
export async function POST(req: Request) {
  try {
    const { integration, tenant } = await authenticateChatbotRequest(req)

    if (!integration.enabled || !integration.textEnabled) {
      throw new ChatbotHttpError(403, 'El chatbot está desactivado o el canal de texto no está habilitado')
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ChatbotHttpError(400, 'Solicitud inválida')
    }
    const keys = Object.keys(body as Record<string, unknown>)
    if (keys.some((key) => !['message', 'branchId'].includes(key))) {
      throw new ChatbotHttpError(400, 'La simulación no admite campos adicionales')
    }

    const rawMessage = (body as { message?: unknown }).message
    const rawBranchId = (body as { branchId?: unknown }).branchId
    const message = typeof rawMessage === 'string' ? rawMessage.trim() : ''
    if (!message || message.length > CHATBOT_POLICY.simulatorMaxMessageLength) {
      throw new ChatbotHttpError(400, `El mensaje debe tener entre 1 y ${CHATBOT_POLICY.simulatorMaxMessageLength} caracteres`)
    }
    if (rawBranchId !== undefined && rawBranchId !== null && typeof rawBranchId !== 'string') {
      throw new ChatbotHttpError(400, 'Sede inválida')
    }
    const branchId = typeof rawBranchId === 'string' && rawBranchId.trim() ? rawBranchId.trim() : null

    const [branches, plans] = await Promise.all([
      prisma.branch.findMany({
        where: { tenantId: tenant.id, isActive: true },
        orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, name: true, code: true, isMain: true, isActive: true },
      }),
      prisma.membershipPlan.findMany({
        where: { tenantId: tenant.id, isActive: true },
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

    if (branchId && !branches.some((branch) => branch.id === branchId)) {
      throw new ChatbotHttpError(400, 'La sede no pertenece a la empresa o está inactiva')
    }

    const catalog = buildOfficialCatalog(plans, branches, tenant.currency || 'USD')
    const db = getChatbotDb()
    const row = await db.chatbotSettings.findUnique({ where: { tenantId: tenant.id } })

    let settings = DEFAULT_CHATBOT_SETTINGS
    if (row) {
      const parsed = validateChatbotSettings({ branches: row.branches })
      if (!parsed.ok) {
        throw new ChatbotHttpError(500, 'La configuración almacenada del chatbot es inválida')
      }
      settings = parsed.value
    }

    const result = runDemoSimulator({ message, branchId, settings, catalog })

    return chatbotJson({
      success: true,
      ...result,
      source: 'allcrm-demo',
      tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
    })
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}
