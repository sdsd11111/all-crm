import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireGymAdmin } from '@/lib/api-guard'
import { getChatbotDb } from '@/lib/chatbot/db'
import {
  DEFAULT_CHATBOT_SETTINGS,
  defaultBranchSettings,
  parseChatbotSettingsUpdate,
  preserveBranchNotifyPhones,
  validateChatbotSettings,
  type BranchSettings,
  type ChatbotSettings,
} from '@/lib/chatbot/settings'
import { recordAudit } from '@/lib/audit'
import { normalizeGymRole } from '@/lib/permissions'

export const dynamic = 'force-dynamic'

async function loadActiveBranches(tenantId: string) {
  return prisma.branch.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, code: true, isMain: true },
    orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
  })
}

function mergeWithActiveBranches(
  branches: Array<{ id: string; name: string; code: string; isMain: boolean }>,
  settings: ChatbotSettings
): ChatbotSettings {
  const existingByBranch = new Map(settings.branches.map((branch) => [branch.branchId, branch]))
  return {
    branches: branches.map((branch) => existingByBranch.get(branch.id) ?? defaultBranchSettings(branch.id)),
    humanNotifyPhones: settings.humanNotifyPhones,
  }
}

function promotionsFingerprint(settings: ChatbotSettings): string {
  return JSON.stringify(
    settings.branches.map((branch) => ({
      branchId: branch.branchId,
      promotions: branch.promotions,
    }))
  )
}

function promotionsSummary(settings: ChatbotSettings): Array<{ branchId: string; count: number; titles: string[] }> {
  return settings.branches.map((branch) => ({
    branchId: branch.branchId,
    count: branch.promotions.length,
    titles: branch.promotions.map((promo) => promo.title).slice(0, 20),
  }))
}

function scheduleFingerprint(settings: ChatbotSettings): string {
  return JSON.stringify(
    settings.branches.map((branch) => ({
      branchId: branch.branchId,
      hours: branch.hours,
      exceptions: branch.exceptions,
    }))
  )
}

function scheduleSummary(settings: ChatbotSettings): Array<{
  branchId: string
  openDays: number
  exceptions: number
}> {
  return settings.branches.map((branch) => ({
    branchId: branch.branchId,
    openDays: branch.hours.filter(Boolean).length,
    exceptions: branch.exceptions.length,
  }))
}

export async function GET(req: Request) {
  try {
    const { ctx, errorResponse } = await requireGymAdmin(req)
    if (errorResponse) return errorResponse
    if (!ctx) return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 401 })

    const branches = await loadActiveBranches(ctx.tenantId)
    const db = getChatbotDb()
    const row = await db.chatbotSettings.findUnique({ where: { tenantId: ctx.tenantId } })

    let version = 0
    let settings: ChatbotSettings = DEFAULT_CHATBOT_SETTINGS
    if (row) {
      const parsed = validateChatbotSettings({
        branches: row.branches,
        humanNotifyPhones: row.humanNotifyPhones ?? undefined,
      })
      if (!parsed.ok) {
        return NextResponse.json(
          { success: false, error: 'La configuración del bot almacenada es inválida. Revisa la landing o la base del chatbot.' },
          { status: 500 }
        )
      }
      version = row.version
      settings = parsed.value
    }
    settings = mergeWithActiveBranches(branches, settings)

    return NextResponse.json({
      success: true,
      version,
      branches,
      settings,
    })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'No se pudo cargar la configuración del bot' },
      { status: error?.status || 500 }
    )
  }
}

export async function PUT(req: Request) {
  try {
    const { ctx, errorResponse } = await requireGymAdmin(req)
    if (errorResponse) return errorResponse
    if (!ctx) return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 401 })

    const body = await req.json().catch(() => null)
    const branches = await loadActiveBranches(ctx.tenantId)
    const db = getChatbotDb()
    const existing = await db.chatbotSettings.findUnique({ where: { tenantId: ctx.tenantId } })
    const bodyRecord =
      body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
    const bodyForParse =
      bodyRecord && !('humanNotifyPhones' in bodyRecord) && existing?.humanNotifyPhones != null
        ? { ...bodyRecord, humanNotifyPhones: existing.humanNotifyPhones }
        : body
    const preservedBody = preserveBranchNotifyPhones(bodyForParse, existing?.branches)
    const parsed = parseChatbotSettingsUpdate(preservedBody, branches.map((branch) => branch.id))
    if (!parsed.ok) {
      return NextResponse.json(
        { success: false, error: parsed.errors[0] || 'Configuración inválida', details: parsed.errors },
        { status: 400 }
      )
    }

    let beforeSettings: ChatbotSettings = DEFAULT_CHATBOT_SETTINGS
    if (existing) {
      const parsedExisting = validateChatbotSettings({
        branches: existing.branches,
        humanNotifyPhones: existing.humanNotifyPhones ?? undefined,
      })
      if (parsedExisting.ok) beforeSettings = parsedExisting.value
    }

    let saved
    let version = 0
    const nextBranches: BranchSettings[] = parsed.value.settings.branches
    const now = new Date()

    if (!existing) {
      if (parsed.value.expectedVersion !== 0) {
        return NextResponse.json(
          { success: false, error: 'La configuración cambió. Recarga antes de guardar.' },
          { status: 409 }
        )
      }
      try {
        saved = await db.chatbotSettings.create({
          data: {
            tenantId: ctx.tenantId,
            branches: nextBranches,
            humanNotifyPhones: parsed.value.settings.humanNotifyPhones,
            version: 1,
            updatedBy: ctx.staffId || ctx.role || 'ADMIN',
            updatedAt: now,
          },
        })
        version = saved.version
      } catch (error) {
        if ((error as { code?: string })?.code === 'P2002') {
          return NextResponse.json(
            { success: false, error: 'La configuración cambió. Recarga antes de guardar.' },
            { status: 409 }
          )
        }
        throw error
      }
    } else {
      if (existing.version !== parsed.value.expectedVersion) {
        return NextResponse.json(
          { success: false, error: 'La configuración cambió. Recarga antes de guardar.' },
          { status: 409 }
        )
      }
      const updated = await db.chatbotSettings.updateMany({
        where: { tenantId: ctx.tenantId, version: parsed.value.expectedVersion },
        data: {
          branches: nextBranches,
          humanNotifyPhones: parsed.value.settings.humanNotifyPhones,
          version: { increment: 1 },
          updatedBy: ctx.staffId || ctx.role || 'ADMIN',
          updatedAt: now,
        },
      })
      if (updated.count === 0) {
        return NextResponse.json(
          { success: false, error: 'La configuración cambió. Recarga antes de guardar.' },
          { status: 409 }
        )
      }
      saved = await db.chatbotSettings.findUnique({ where: { tenantId: ctx.tenantId } })
      if (!saved) throw new Error('No se pudo leer la configuración guardada')
      version = saved.version
    }

    const afterSettings = parsed.value.settings
    const actorType = normalizeGymRole(ctx.role) ?? 'OWNER'
    const actor = { type: actorType, id: ctx.staffId ?? null, role: ctx.role || 'OWNER' }
    if (promotionsFingerprint(beforeSettings) !== promotionsFingerprint(afterSettings)) {
      await recordAudit({
        tenantId: ctx.tenantId,
        actor,
        branchId: null,
        action: 'CHATBOT_PROMOTIONS_UPDATE',
        entityType: 'ChatbotSettings',
        entityId: ctx.tenantId,
        metadata: {
          source: 'ALLCRM_PANEL',
          version,
          before: promotionsSummary(beforeSettings),
          after: promotionsSummary(afterSettings),
        },
      })
    }
    if (scheduleFingerprint(beforeSettings) !== scheduleFingerprint(afterSettings)) {
      await recordAudit({
        tenantId: ctx.tenantId,
        actor,
        branchId: null,
        action: 'CHATBOT_SCHEDULE_UPDATE',
        entityType: 'ChatbotSettings',
        entityId: ctx.tenantId,
        metadata: {
          source: 'ALLCRM_PANEL',
          version,
          after: scheduleSummary(afterSettings),
        },
      })
    }
    if (JSON.stringify(beforeSettings.humanNotifyPhones) !== JSON.stringify(afterSettings.humanNotifyPhones)) {
      await recordAudit({
        tenantId: ctx.tenantId,
        actor,
        branchId: null,
        action: 'CHATBOT_NOTIFICATIONS_UPDATE',
        entityType: 'ChatbotSettings',
        entityId: ctx.tenantId,
        metadata: {
          source: 'ALLCRM_PANEL',
          version,
          beforeCount: beforeSettings.humanNotifyPhones.length,
          afterCount: afterSettings.humanNotifyPhones.length,
          phones: afterSettings.humanNotifyPhones,
        },
      })
    }

    return NextResponse.json({
      success: true,
      version,
      settings: {
        branches: nextBranches,
        humanNotifyPhones: parsed.value.settings.humanNotifyPhones,
      },
    })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'No se pudo guardar la configuración del bot' },
      { status: error?.status || 500 }
    )
  }
}
