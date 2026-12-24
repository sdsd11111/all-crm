import { NextResponse } from 'next/server'
import { requireGymAdmin } from '@/lib/api-guard'
import { getChatbotDb } from '@/lib/chatbot/db'
import { validateAdminPhones } from '@/lib/chatbot/admin-commands'
import { recordAudit } from '@/lib/audit'
import { normalizeGymRole } from '@/lib/permissions'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const { ctx, errorResponse } = await requireGymAdmin(req)
    if (errorResponse) return errorResponse
    if (!ctx) return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 401 })

    const db = getChatbotDb()
    const [phones, corrections] = await Promise.all([
      db.chatbotAdminPhone.findMany({
        where: { tenantId: ctx.tenantId },
        orderBy: { createdAt: 'asc' },
        select: { phone: true },
      }),
      db.chatbotCorrection.findMany({
        where: { tenantId: ctx.tenantId },
        orderBy: { createdAt: 'asc' },
        select: { id: true, text: true, createdAt: true },
      }),
    ])

    return NextResponse.json({
      success: true,
      adminPhones: phones.map((row) => row.phone),
      corrections: corrections.map((row) => ({
        id: row.id,
        text: row.text,
        createdAt: row.createdAt.toISOString(),
      })),
    })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'No se pudo cargar la configuración del número autorizado' },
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
    const parsed = validateAdminPhones((body as Record<string, unknown>).adminPhones)
    if (!parsed.ok) {
      return NextResponse.json(
        { success: false, error: parsed.errors[0] || 'Número autorizado inválido', details: parsed.errors },
        { status: 400 }
      )
    }

    const db = getChatbotDb()
    const existing = await db.chatbotAdminPhone.findMany({
      where: { tenantId: ctx.tenantId },
      select: { phone: true },
    })
    const beforePhones = existing.map((row) => row.phone).sort()
    const nextPhones = parsed.value

    await db.$transaction(async (tx) => {
      await tx.chatbotAdminPhone.deleteMany({ where: { tenantId: ctx.tenantId } })
      for (const phone of nextPhones) {
        await tx.chatbotAdminPhone.create({
          data: {
            tenantId: ctx.tenantId,
            phone,
            createdBy: ctx.staffId || ctx.role || 'ADMIN',
          },
        })
      }
    })

    if (JSON.stringify(beforePhones) !== JSON.stringify([...nextPhones].sort())) {
      const actorType = normalizeGymRole(ctx.role) ?? 'OWNER'
      await recordAudit({
        tenantId: ctx.tenantId,
        actor: { type: actorType, id: ctx.staffId ?? null, role: ctx.role || 'OWNER' },
        branchId: null,
        action: 'CHATBOT_ADMIN_PHONES_UPDATE',
        entityType: 'ChatbotAdminPhone',
        entityId: ctx.tenantId,
        metadata: {
          source: 'PANEL',
          beforeCount: beforePhones.length,
          afterCount: nextPhones.length,
          phones: nextPhones,
        },
      })
    }

    return NextResponse.json({ success: true, adminPhones: nextPhones })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'No se pudo guardar el número autorizado' },
      { status: error?.status || 500 }
    )
  }
}

export async function DELETE(req: Request) {
  try {
    const { ctx, errorResponse } = await requireGymAdmin(req)
    if (errorResponse) return errorResponse
    if (!ctx) return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 401 })

    const id = new URL(req.url).searchParams.get('id')?.trim() || ''
    if (!id || id.length > 191) {
      return NextResponse.json({ success: false, error: 'Corrección inválida' }, { status: 400 })
    }

    const db = getChatbotDb()
    const correction = await db.chatbotCorrection.findFirst({
      where: { tenantId: ctx.tenantId, id },
      select: { id: true },
    })
    if (!correction) {
      return NextResponse.json({ success: false, error: 'Corrección no encontrada' }, { status: 404 })
    }
    await db.chatbotCorrection.deleteMany({ where: { tenantId: ctx.tenantId, id: correction.id } })

    const actorType = normalizeGymRole(ctx.role) ?? 'OWNER'
    await recordAudit({
      tenantId: ctx.tenantId,
      actor: { type: actorType, id: ctx.staffId ?? null, role: ctx.role || 'OWNER' },
      branchId: null,
      action: 'CHATBOT_CORRECTION_DELETE',
      entityType: 'ChatbotCorrection',
      entityId: correction.id,
      metadata: { source: 'PANEL', correctionId: correction.id },
    })

    return NextResponse.json({ success: true, id: correction.id })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'No se pudo eliminar la corrección' },
      { status: error?.status || 500 }
    )
  }
}
