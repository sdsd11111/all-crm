import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canManagePlans, normalizeGymRole } from '@/lib/permissions'
import { recordAudit } from '@/lib/audit'

function planAppliesToBranch(plan: { branchId: string | null }, branchId: string): boolean {
  if (!plan.branchId) return true
  return plan.branchId
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(branchId)
}

// GET /api/club/plans: Lista los planes de membresía visibles según rol y sede
export async function GET(req: Request) {
  try {
    const { tenantId, role, branchId: activeBranchId, allowedBranchIds } = await getTenantFromRequest(req)
    const { searchParams } = new URL(req.url)
    const queryBranchId = searchParams.get('branchId')
    const normalizedRole = normalizeGymRole(role)

    if (!normalizedRole) {
      return NextResponse.json({ error: 'Rol sin acceso' }, { status: 403 })
    }

    const plans = await prisma.membershipPlan.findMany({
      where: { tenantId },
      orderBy: { price: 'asc' },
      include: {
        branch: { select: { id: true, name: true, code: true } },
      },
    })

    let filteredPlans = plans

    if (normalizedRole === 'MANAGER') {
      const targetBranchId =
        queryBranchId && queryBranchId !== 'all' && allowedBranchIds.includes(queryBranchId)
          ? queryBranchId
          : activeBranchId

      filteredPlans = targetBranchId
        ? plans.filter((plan) => planAppliesToBranch(plan, targetBranchId))
        : []
    } else {
      const targetBranchId =
        queryBranchId === 'all'
          ? undefined
          : queryBranchId || activeBranchId || undefined

      filteredPlans = targetBranchId
        ? plans.filter((plan) => planAppliesToBranch(plan, targetBranchId))
        : plans
    }

    return NextResponse.json({ success: true, plans: filteredPlans })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// POST /api/club/plans: Crea un nuevo plan (Admin only)
export async function POST(req: Request) {
  try {
    const { tenantId, role, staffId, branchId: activeBranchId } = await getTenantFromRequest(req)
    if (!canManagePlans(role)) {
      return NextResponse.json(
        { error: 'No autorizado: solo el administrador puede gestionar planes' },
        { status: 403 }
      )
    }

    const { name, price, durationDays, cashbackAmount, branchId, branchIds, targetBranchId } = await req.json()

    if (!name || price === undefined) {
      return NextResponse.json({ error: 'Nombre y precio son obligatorios' }, { status: 400 })
    }

    let finalBranchId: string | null = null
    if (Array.isArray(branchIds)) {
      finalBranchId = branchIds.filter(Boolean).join(',') || null
    } else if (targetBranchId !== undefined) {
      finalBranchId = targetBranchId || null
    } else if (branchId !== undefined) {
      finalBranchId = branchId || null
    } else if (activeBranchId) {
      finalBranchId = activeBranchId
    }

    const plan = await prisma.membershipPlan.create({
      data: {
        tenantId,
        branchId: finalBranchId,
        name: name.trim(),
        price: Number(price),
        durationDays: durationDays ? parseInt(durationDays) : 30,
        cashbackAmount: cashbackAmount !== undefined ? Number(cashbackAmount) : 0,
        isActive: true,
      },
      include: {
        branch: { select: { id: true, name: true, code: true } },
      },
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      branchId: finalBranchId || activeBranchId || null,
      action: 'PLAN_CREATE',
      entityType: 'MembershipPlan',
      entityId: plan.id,
      metadata: {
        name: plan.name,
        branchId: finalBranchId,
        price: Number(plan.price),
        durationDays: plan.durationDays,
        cashbackAmount: Number(plan.cashbackAmount),
        isActive: plan.isActive,
      },
    })

    return NextResponse.json({ success: true, plan })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// PUT /api/club/plans: Edita un plan existente (Admin only)
export async function PUT(req: Request) {
  try {
    const { tenantId, role, staffId } = await getTenantFromRequest(req)
    if (!canManagePlans(role)) {
      return NextResponse.json(
        { error: 'No autorizado: solo el administrador puede gestionar planes' },
        { status: 403 }
      )
    }

    const { id, name, price, durationDays, cashbackAmount, isActive, branchId, branchIds } = await req.json()

    if (!id) {
      return NextResponse.json({ error: 'ID es obligatorio' }, { status: 400 })
    }

    const existing = await prisma.membershipPlan.findFirst({
      where: { id, tenantId },
    })

    if (!existing) {
      return NextResponse.json({ error: 'Plan no encontrado' }, { status: 404 })
    }

    let finalBranchId: string | null | undefined = undefined
    if (Array.isArray(branchIds)) {
      finalBranchId = branchIds.filter(Boolean).join(',') || null
    } else if (branchId !== undefined) {
      finalBranchId = branchId || null
    }

    const updated = await prisma.membershipPlan.update({
      where: { id },
      data: {
        name: name !== undefined ? name.trim() : undefined,
        price: price !== undefined ? Number(price) : undefined,
        durationDays: durationDays !== undefined ? parseInt(durationDays) : undefined,
        cashbackAmount: cashbackAmount !== undefined ? Number(cashbackAmount) : undefined,
        isActive: isActive !== undefined ? Boolean(isActive) : undefined,
        ...(finalBranchId !== undefined ? { branchId: finalBranchId } : {}),
      },
      include: {
        branch: { select: { id: true, name: true, code: true } },
      },
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      action: 'PLAN_UPDATE',
      entityType: 'MembershipPlan',
      entityId: updated.id,
      metadata: {
        name: updated.name,
        branchId: updated.branchId,
        price: Number(updated.price),
        durationDays: updated.durationDays,
        cashbackAmount: Number(updated.cashbackAmount),
        isActive: updated.isActive,
        previous: {
          name: existing.name,
          price: Number(existing.price),
          durationDays: existing.durationDays,
          cashbackAmount: Number(existing.cashbackAmount),
          isActive: existing.isActive,
        },
      },
    })

    return NextResponse.json({ success: true, plan: updated })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// DELETE /api/club/plans?id=... : Elimina un plan (Admin only)
export async function DELETE(req: Request) {
  try {
    const { tenantId, role, staffId } = await getTenantFromRequest(req)
    if (!canManagePlans(role)) {
      return NextResponse.json(
        { error: 'No autorizado: solo el administrador puede gestionar planes' },
        { status: 403 }
      )
    }

    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json({ error: 'ID no especificado' }, { status: 400 })
    }

    const existing = await prisma.membershipPlan.findFirst({
      where: { id, tenantId },
    })

    if (!existing) {
      return NextResponse.json({ error: 'Plan no encontrado' }, { status: 404 })
    }

    await prisma.membershipPlan.delete({
      where: { id },
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      action: 'PLAN_DELETE',
      entityType: 'MembershipPlan',
      entityId: existing.id,
      metadata: {
        name: existing.name,
        branchId: existing.branchId,
        price: Number(existing.price),
        durationDays: existing.durationDays,
        cashbackAmount: Number(existing.cashbackAmount),
      },
    })

    return NextResponse.json({ success: true, message: 'Plan eliminado' })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
