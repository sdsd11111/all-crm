import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireGymAdmin } from '@/lib/api-guard'
import { getChatbotDb } from '@/lib/chatbot/db'
import {
  DEFAULT_CHATBOT_SETTINGS,
  defaultBranchSettings,
  parseChatbotSettingsUpdate,
  validateChatbotSettings,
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
  branches: Array<{ id: string }>,
  settings: ChatbotSettings
): ChatbotSettings {
  const existingByBranch = new Map(settings.branches.map((branch) => [branch.branchId, branch]))
  return {
    branches: branches.map((branch) => existingByBranch.get(branch.id) ?? defaultBranchSettings(branch.id)),
    humanNotifyPhones: settings.humanNotifyPhones,
  }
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
          { success: false, error: 'La configuración del bot almacenada es inválida.' },
          { status: 500 }
        )
      }
      version = row.version
      settings = parsed.value
    }
    settings = mergeWithActiveBranches(branches, settings)
    const notices = await db.chatbotStaffNotice
      .findMany({
        where: { tenantId: ctx.tenantId },
        orderBy: { sentAt: 'desc' },
        take: 50,
      })
      .catch(() => [])
    return NextResponse.json({
      success: true,
      version,
      humanNotifyPhones: settings.humanNotifyPhones,
      branches: branches.map((branch) => {
        const branchSettings = settings.branches.find((item) => item.branchId === branch.id)
        return {
          id: branch.id,
          name: branch.name,
          code: branch.code,
          isMain: branch.isMain,
          notifyPhones: branchSettings?.notifyPhones ?? [],
          notifyStaff: branchSettings?.notifyStaff ?? [],
        }
      }),
      notices: notices.map((notice) => ({
        id: notice.id,
        branchName: notice.branchName,
        staffName: notice.staffName,
        staffPhone: notice.staffPhone,
        customerName: notice.customerName,
        customerPhone: notice.customerPhone,
        mode: notice.mode,
        status: notice.status,
        error: notice.error,
        sentAt: notice.sentAt,
        answeredAt: notice.answeredAt,
        responseSeconds: notice.responseSeconds,
      })),
    })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'No se pudo cargar la configuración' },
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
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ success: false, error: 'Solicitud inválida' }, { status: 400 })
    }
    const input = body as Record<string, unknown>
    const branches = await loadActiveBranches(ctx.tenantId)
    const db = getChatbotDb()
    const existing = await db.chatbotSettings.findUnique({ where: { tenantId: ctx.tenantId } })

    let current: ChatbotSettings = DEFAULT_CHATBOT_SETTINGS
    if (existing) {
      const parsedExisting = validateChatbotSettings({
        branches: existing.branches,
        humanNotifyPhones: existing.humanNotifyPhones ?? undefined,
      })
      if (parsedExisting.ok) current = mergeWithActiveBranches(branches, parsedExisting.value)
    } else {
      current = mergeWithActiveBranches(branches, DEFAULT_CHATBOT_SETTINGS)
    }

    const branchPhonesInput =
      input.branchNotifyPhones &&
      typeof input.branchNotifyPhones === 'object' &&
      !Array.isArray(input.branchNotifyPhones)
        ? (input.branchNotifyPhones as Record<string, unknown>)
        : null
    const activeBranchIds = new Set(branches.map((branch) => branch.id))
    if (branchPhonesInput) {
      for (const branchId of Object.keys(branchPhonesInput)) {
        if (!activeBranchIds.has(branchId)) {
          return NextResponse.json(
            { success: false, error: 'La sede indicada no pertenece a la empresa o está inactiva' },
            { status: 400 }
          )
        }
      }
    }
    const branchStaffInput =
      input.branchNotifyStaff &&
      typeof input.branchNotifyStaff === 'object' &&
      !Array.isArray(input.branchNotifyStaff)
        ? (input.branchNotifyStaff as Record<string, unknown>)
        : null
    if (branchStaffInput) {
      for (const branchId of Object.keys(branchStaffInput)) {
        if (!activeBranchIds.has(branchId)) {
          return NextResponse.json(
            { success: false, error: 'La sede indicada no pertenece a la empresa o está inactiva' },
            { status: 400 }
          )
        }
      }
    }
    const nextBranches = current.branches.map((branch) => {
      let next = branch
      const rawPhones = branchPhonesInput?.[branch.branchId]
      if (rawPhones !== undefined) next = { ...next, notifyPhones: rawPhones as string[] }
      const rawStaff = branchStaffInput?.[branch.branchId]
      if (rawStaff !== undefined) next = { ...next, notifyStaff: rawStaff as typeof branch.notifyStaff }
      return next
    })

    const parsed = parseChatbotSettingsUpdate(
      {
        version: input.version,
        branches: nextBranches,
        humanNotifyPhones: input.humanNotifyPhones ?? [],
      },
      branches.map((branch) => branch.id)
    )
    if (!parsed.ok) {
      return NextResponse.json(
        { success: false, error: parsed.errors[0] || 'Configuración inválida', details: parsed.errors },
        { status: 400 }
      )
    }

    const now = new Date()
    const nextPhones = parsed.value.settings.humanNotifyPhones
    let version = 0
    if (!existing) {
      if (parsed.value.expectedVersion !== 0) {
        return NextResponse.json(
          { success: false, error: 'La configuración cambió. Recarga antes de guardar.' },
          { status: 409 }
        )
      }
      try {
        const created = await db.chatbotSettings.create({
          data: {
            tenantId: ctx.tenantId,
            branches: parsed.value.settings.branches,
            humanNotifyPhones: nextPhones,
            version: 1,
            updatedBy: ctx.staffId || ctx.role || 'ADMIN',
            updatedAt: now,
          },
        })
        version = created.version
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
          branches: parsed.value.settings.branches,
          humanNotifyPhones: nextPhones,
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
      version = existing.version + 1
    }

    const nextBranchNotify = parsed.value.settings.branches.map((branch) => ({
      branchId: branch.branchId,
      notifyPhones: branch.notifyPhones,
      notifyStaff: branch.notifyStaff,
    }))
    const beforeBranchNotify = current.branches.map((branch) => ({
      branchId: branch.branchId,
      notifyPhones: branch.notifyPhones,
      notifyStaff: branch.notifyStaff,
    }))
    if (
      JSON.stringify(current.humanNotifyPhones) !== JSON.stringify(nextPhones) ||
      JSON.stringify(beforeBranchNotify) !== JSON.stringify(nextBranchNotify)
    ) {
      const actorType = normalizeGymRole(ctx.role) ?? 'OWNER'
      await recordAudit({
        tenantId: ctx.tenantId,
        actor: { type: actorType, id: ctx.staffId ?? null, role: ctx.role || 'OWNER' },
        branchId: null,
        action: 'CHATBOT_NOTIFICATIONS_UPDATE',
        entityType: 'ChatbotSettings',
        entityId: ctx.tenantId,
        metadata: {
          beforeCount: current.humanNotifyPhones.length,
          afterCount: nextPhones.length,
          phones: nextPhones,
          branchNotifyPhones: nextBranchNotify,
        },
      })
    }

    return NextResponse.json({
      success: true,
      version,
      humanNotifyPhones: nextPhones,
      branches: branches.map((branch) => {
        const branchSettings = parsed.value.settings.branches.find(
          (item) => item.branchId === branch.id
        )
        return {
          id: branch.id,
          name: branch.name,
          code: branch.code,
          isMain: branch.isMain,
          notifyPhones: branchSettings?.notifyPhones ?? [],
          notifyStaff: branchSettings?.notifyStaff ?? [],
        }
      }),
    })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'No se pudo guardar la configuración' },
      { status: error?.status || 500 }
    )
  }
}
