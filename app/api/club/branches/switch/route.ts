import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { signTenantToken, TENANT_COOKIE_NAME } from '@/lib/auth'
import { canAccessBranch, normalizeGymRole } from '@/lib/permissions'
import { recordAudit } from '@/lib/audit'

// POST /api/club/branches/switch - Mint a new JWT with the selected branchId
export async function POST(req: Request) {
  try {
    const { tenantId, tenantSlug, role, allowedBranchIds, staffId, panelModules } = await getTenantFromRequest(req)

    const body = await req.json()
    const { branchId } = body

    if (!branchId) {
      return NextResponse.json(
        { success: false, error: 'branchId es requerido' },
        { status: 400 }
      )
    }

    if (!canAccessBranch(role, allowedBranchIds, branchId)) {
      return NextResponse.json(
        { success: false, error: 'No autorizado para operar esta sede' },
        { status: 403 }
      )
    }

    const branch = await prisma.branch.findFirst({
      where: { id: branchId, tenantId, isActive: true },
    })

    if (!branch) {
      return NextResponse.json(
        { success: false, error: 'Sucursal no encontrada o inactiva' },
        { status: 404 }
      )
    }

    const effectiveRole = normalizeGymRole(role) ?? 'MANAGER'
    const newToken = await signTenantToken(
      tenantId,
      tenantSlug,
      effectiveRole,
      branchId,
      staffId,
      panelModules
    )

    await recordAudit({
      tenantId,
      actor: {
        type: effectiveRole,
        id: staffId ?? null,
        role: effectiveRole,
      },
      branchId,
      action: 'BRANCH_SWITCH',
      entityType: 'Branch',
      entityId: branch.id,
      metadata: { branchName: branch.name },
    })

    const response = NextResponse.json({ success: true, branch })

    response.cookies.set(TENANT_COOKIE_NAME, newToken, {
      httpOnly: true,
      path: '/',
      maxAge: 604800,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    })

    return response
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: error.status ?? 500 }
    )
  }
}
