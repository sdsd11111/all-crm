import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canManageBranches, filterBranchesForRole } from '@/lib/permissions'
import { recordAudit } from '@/lib/audit'

function branchCodeFromName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 20)
}

// GET /api/club/branches - Returns branches visible for the authenticated role
export async function GET(req: Request) {
  try {
    const { tenantId, role, allowedBranchIds } = await getTenantFromRequest(req)

    const allBranches = await prisma.branch.findMany({
      where: { tenantId },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
      include: {
        _count: {
          select: {
            staff: { where: { isActive: true } },
            payments: true,
          },
        },
      },
    })

    const branches = filterBranchesForRole(allBranches, role, allowedBranchIds)

    return NextResponse.json({ success: true, branches })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: error.status ?? 500 }
    )
  }
}

// POST /api/club/branches - Create a new branch for the tenant (Admin only)
export async function POST(req: Request) {
  try {
    const { tenantId, role, staffId } = await getTenantFromRequest(req)
    if (!canManageBranches(role)) {
      return NextResponse.json(
        { success: false, error: 'No autorizado: solo el administrador puede crear sedes' },
        { status: 403 }
      )
    }

    const body = await req.json()
    const { name, address, phone, evolutionInstanceName } = body

    if (!name?.trim()) {
      return NextResponse.json(
        { success: false, error: 'El nombre de la sucursal es obligatorio' },
        { status: 400 }
      )
    }

    const code = branchCodeFromName(name.trim())

    const existing = await prisma.branch.findUnique({
      where: { tenantId_code: { tenantId, code } },
    })
    if (existing) {
      return NextResponse.json(
        { success: false, error: `Ya existe una sucursal con el código '${code}'` },
        { status: 400 }
      )
    }

    const branch = await prisma.branch.create({
      data: {
        tenantId,
        name: name.trim(),
        code,
        address: address?.trim() || null,
        phone: phone?.trim() || null,
        evolutionInstanceName: evolutionInstanceName?.trim() || null,
        isMain: false,
        isActive: true,
      },
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      branchId: branch.id,
      action: 'BRANCH_CREATE',
      entityType: 'Branch',
      entityId: branch.id,
      metadata: { name: branch.name, code: branch.code },
    })

    return NextResponse.json({ success: true, branch })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: error.status ?? 500 }
    )
  }
}
