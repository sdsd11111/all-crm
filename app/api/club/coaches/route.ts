import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canManageStaff } from '@/lib/permissions'
import { recordAudit } from '@/lib/audit'

// GET /api/club/coaches: Lista los entrenadores/personal de la sucursal activa
export async function GET(req: Request) {
  try {
    const { tenantId, branchId } = await getTenantFromRequest(req)

    const whereClause: any = { tenantId }
    if (branchId) {
      whereClause.branchId = branchId
    }

    const coaches = await prisma.staff.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' },
      include: {
        branch: { select: { id: true, name: true, code: true } },
      },
    })

    return NextResponse.json({ coaches })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// POST /api/club/coaches: Crear nuevo entrenador asociado a la sucursal activa (Admin only)
export async function POST(req: Request) {
  try {
    const { tenantId, branchId, role, staffId } = await getTenantFromRequest(req)
    if (!canManageStaff(role)) {
      return NextResponse.json(
        { error: 'No autorizado: solo el administrador puede gestionar personal' },
        { status: 403 }
      )
    }

    const { name, role: staffRole, avatarUrl, targetBranchId } = await req.json()

    if (!name?.trim()) {
      return NextResponse.json({ error: 'El nombre es obligatorio' }, { status: 400 })
    }

    const finalBranchId = targetBranchId || branchId || null
    if (finalBranchId) {
      const branch = await prisma.branch.findFirst({
        where: { id: finalBranchId, tenantId, isActive: true },
        select: { id: true },
      })
      if (!branch) {
        return NextResponse.json({ error: 'Sucursal no encontrada o inactiva' }, { status: 400 })
      }
    }

    const newCoach = await prisma.staff.create({
      data: {
        tenantId,
        branchId: finalBranchId,
        name: name.trim(),
        role: staffRole || 'TRAINER',
        avatarUrl: avatarUrl?.trim() || null,
        isActive: true,
      },
      include: {
        branch: { select: { id: true, name: true, code: true } },
      },
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      branchId: finalBranchId,
      action: 'COACH_CREATE',
      entityType: 'Staff',
      entityId: newCoach.id,
      metadata: { name: newCoach.name, staffRole: newCoach.role },
    })

    return NextResponse.json({ success: true, coach: newCoach })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// PUT /api/club/coaches: Actualizar avatar u otros datos del entrenador (Admin only)
export async function PUT(req: Request) {
  try {
    const { tenantId, role, staffId } = await getTenantFromRequest(req)
    if (!canManageStaff(role)) {
      return NextResponse.json(
        { error: 'No autorizado: solo el administrador puede gestionar personal' },
        { status: 403 }
      )
    }

    const { id, name, role: staffRole, avatarUrl } = await req.json()

    if (!id) {
      return NextResponse.json({ error: 'ID requerido' }, { status: 400 })
    }

    const existing = await prisma.staff.findFirst({
      where: { id, tenantId },
      select: { id: true, branchId: true, role: true, name: true },
    })
    if (!existing) {
      return NextResponse.json({ error: 'Personal no encontrado' }, { status: 404 })
    }

    const updatedCoach = await prisma.staff.updateMany({
      where: { id, tenantId },
      data: {
        ...(name ? { name: name.trim() } : {}),
        ...(staffRole ? { role: staffRole } : {}),
        ...(avatarUrl !== undefined ? { avatarUrl: avatarUrl ? avatarUrl.trim() : null } : {}),
      },
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      branchId: existing.branchId,
      action: 'COACH_UPDATE',
      entityType: 'Staff',
      entityId: id,
      metadata: { name: name?.trim() || existing.name },
    })

    return NextResponse.json({ success: true, updated: updatedCoach })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// DELETE /api/club/coaches: Eliminar entrenador garantizando aislamiento multi-tenant (Admin only)
export async function DELETE(req: Request) {
  try {
    const { tenantId, role, staffId } = await getTenantFromRequest(req)
    if (!canManageStaff(role)) {
      return NextResponse.json(
        { error: 'No autorizado: solo el administrador puede gestionar personal' },
        { status: 403 }
      )
    }

    const { searchParams } = new URL(req.url)
    const coachId = searchParams.get('id')

    if (!coachId) {
      return NextResponse.json({ error: 'ID requerido' }, { status: 400 })
    }

    const existing = await prisma.staff.findFirst({
      where: { id: coachId, tenantId },
      select: { id: true, name: true, branchId: true, role: true },
    })
    if (!existing) {
      return NextResponse.json({ error: 'Personal no encontrado' }, { status: 404 })
    }
    if (existing.role === 'MANAGER') {
      return NextResponse.json(
        { error: 'Los usuarios Manager se desactivan desde Usuarios, no se eliminan aquí' },
        { status: 400 }
      )
    }

    await prisma.staff.deleteMany({
      where: { id: coachId, tenantId },
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      branchId: existing.branchId,
      action: 'COACH_DELETE',
      entityType: 'Staff',
      entityId: existing.id,
      metadata: { name: existing.name },
    })

    return NextResponse.json({ success: true })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
