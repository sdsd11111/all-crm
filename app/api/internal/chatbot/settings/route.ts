import { prisma } from '@/lib/prisma'
import { authenticateChatbotRequest } from '@/lib/chatbot/auth'
import { getChatbotDb } from '@/lib/chatbot/db'
import { ChatbotHttpError } from '@/lib/chatbot/errors'
import { chatbotErrorResponse, chatbotJson } from '@/lib/chatbot/http'
import { recordAudit } from '@/lib/audit'
import {
  DEFAULT_CHATBOT_SETTINGS,
  parseChatbotSettingsUpdate,
  preserveBranchNotifyPhones,
  validateChatbotSettings,
} from '@/lib/chatbot/settings'

export const dynamic = 'force-dynamic'

function settingsFromRow(row: { version: number; branches: unknown; humanNotifyPhones?: unknown }) {
  const parsed = validateChatbotSettings({
    branches: row.branches,
    humanNotifyPhones: row.humanNotifyPhones ?? undefined,
  })
  if (!parsed.ok) {
    throw new ChatbotHttpError(500, 'La configuración almacenada del chatbot es inválida')
  }
  return { version: row.version, settings: parsed.value }
}

function promotionsFingerprint(branches: Array<{ branchId: string; promotions: unknown[] }>): string {
  return JSON.stringify(
    branches.map((branch) => ({ branchId: branch.branchId, promotions: branch.promotions }))
  )
}

function promotionsSummary(branches: Array<{ branchId: string; promotions: Array<{ title: string }> }>) {
  return branches.map((branch) => ({
    branchId: branch.branchId,
    count: branch.promotions.length,
    titles: branch.promotions.map((promo) => promo.title).slice(0, 20),
  }))
}

export async function GET(req: Request) {
  try {
    const { integration, tenant } = await authenticateChatbotRequest(req)
    const db = getChatbotDb()
    const row = await db.chatbotSettings.findUnique({ where: { tenantId: tenant.id } })

    return chatbotJson({
      success: true,
      integration: {
        enabled: integration.enabled,
        textEnabled: integration.textEnabled,
        audioEnabled: integration.audioEnabled,
        imageEnabled: integration.imageEnabled,
        activationVersion: integration.activationVersion,
      },
      ...(row ? settingsFromRow(row) : { version: 0, settings: DEFAULT_CHATBOT_SETTINGS }),
    })
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}

export async function PUT(req: Request) {
  try {
    const { integration, tenant } = await authenticateChatbotRequest(req)
    const body = await req.json().catch(() => null)

    const branches = await prisma.branch.findMany({
      where: { tenantId: tenant.id, isActive: true },
      select: { id: true },
    })
    const db = getChatbotDb()
    const existing = await db.chatbotSettings.findUnique({ where: { tenantId: tenant.id } })
    const bodyRecord =
      body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
    const bodyForParse =
      bodyRecord && !('humanNotifyPhones' in bodyRecord) && existing?.humanNotifyPhones != null
        ? { ...bodyRecord, humanNotifyPhones: existing.humanNotifyPhones }
        : body
    const preservedBody = preserveBranchNotifyPhones(bodyForParse, existing?.branches)
    const parsed = parseChatbotSettingsUpdate(preservedBody, branches.map((branch) => branch.id))
    if (!parsed.ok) {
      throw new ChatbotHttpError(400, 'Configuración inválida', parsed.errors)
    }
    const beforeBranches = existing
      ? (() => {
          const parsedExisting = validateChatbotSettings({ branches: existing.branches })
          return parsedExisting.ok ? parsedExisting.value.branches : []
        })()
      : []

    const auditPromotionsIfChanged = async (afterBranches: typeof parsed.value.settings.branches, version: number) => {
      if (promotionsFingerprint(beforeBranches) === promotionsFingerprint(afterBranches)) return
      await recordAudit({
        tenantId: tenant.id,
        actor: { type: 'SYSTEM', id: integration.id, role: 'LANDING' },
        branchId: null,
        action: 'CHATBOT_PROMOTIONS_UPDATE',
        entityType: 'ChatbotSettings',
        entityId: tenant.id,
        metadata: {
          source: 'LANDING',
          version,
          before: promotionsSummary(beforeBranches),
          after: promotionsSummary(afterBranches),
        },
      })
    }

    if (!existing) {
      if (parsed.value.expectedVersion !== 0) {
        throw new ChatbotHttpError(409, 'La configuración cambió. Recarga antes de guardar.')
      }
      try {
        const created = await db.chatbotSettings.create({
          data: {
            tenantId: tenant.id,
            branches: parsed.value.settings.branches,
            humanNotifyPhones: parsed.value.settings.humanNotifyPhones,
            version: 1,
            updatedBy: integration.id,
          },
        })
        await auditPromotionsIfChanged(parsed.value.settings.branches, created.version)
        return chatbotJson({ success: true, ...settingsFromRow(created) })
      } catch (error) {
        if ((error as { code?: string })?.code === 'P2002') {
          throw new ChatbotHttpError(409, 'La configuración cambió. Recarga antes de guardar.')
        }
        throw error
      }
    }

    if (existing.version !== parsed.value.expectedVersion) {
      throw new ChatbotHttpError(409, 'La configuración cambió. Recarga antes de guardar.')
    }

    const updated = await db.chatbotSettings.updateMany({
      where: { tenantId: tenant.id, version: parsed.value.expectedVersion },
      data: {
        branches: parsed.value.settings.branches,
        humanNotifyPhones: parsed.value.settings.humanNotifyPhones,
        version: { increment: 1 },
        updatedBy: integration.id,
      },
    })
    if (updated.count === 0) {
      throw new ChatbotHttpError(409, 'La configuración cambió. Recarga antes de guardar.')
    }

    const saved = await db.chatbotSettings.findUnique({ where: { tenantId: tenant.id } })
    if (!saved) throw new ChatbotHttpError(500, 'No se pudo leer la configuración guardada')
    await auditPromotionsIfChanged(parsed.value.settings.branches, saved.version)
    return chatbotJson({ success: true, ...settingsFromRow(saved) })
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}
