import { prisma } from '@/lib/prisma'
import { authenticateChatbotRequest } from '@/lib/chatbot/auth'
import { buildOfficialCatalog } from '@/lib/chatbot/catalog'
import { chatbotErrorResponse, chatbotJson } from '@/lib/chatbot/http'

export const dynamic = 'force-dynamic'

// GET /api/internal/chatbot/catalog
// Lectura de solo lectura de planes oficiales y sedes. Requiere credencial de servidor.
export async function GET(req: Request) {
  try {
    const { integration, tenant } = await authenticateChatbotRequest(req)

    const [branches, plans] = await Promise.all([
      prisma.branch.findMany({
        where: { tenantId: tenant.id, isActive: true },
        orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, name: true, code: true, isMain: true, isActive: true, address: true, phone: true },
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

    const catalog = buildOfficialCatalog(plans, branches, tenant.currency || 'USD')

    return chatbotJson({
      success: true,
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        currency: tenant.currency || 'USD',
      },
      integration: {
        enabled: integration.enabled,
        textEnabled: integration.textEnabled,
        audioEnabled: integration.audioEnabled,
        imageEnabled: integration.imageEnabled,
        activationVersion: integration.activationVersion,
      },
      ...catalog,
      generatedAt: new Date().toISOString(),
    })
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}
