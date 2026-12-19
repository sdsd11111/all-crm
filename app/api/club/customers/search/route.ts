import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { isGymAdmin, normalizeGymRole } from '@/lib/permissions'
import { hasPanelModule } from '@/lib/panel-modules'

// GET /api/club/customers/search?q=...: Búsqueda rápida de socio para el Monitor de Recepción
export async function GET(req: Request) {
  try {
    const { tenantId, role, branchId, allowedBranchIds, panelModules } = await getTenantFromRequest(req)
    if (!normalizeGymRole(role) || !hasPanelModule(role, panelModules, 'dashboard')) {
      return NextResponse.json({ error: 'No autorizado para el módulo de Recepción & Caja' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const q = (searchParams.get('q') || '').trim()

    const baseWhere: any = { tenantId }
    if (!isGymAdmin(role)) {
      if (!branchId || !allowedBranchIds.includes(branchId)) {
        return NextResponse.json({ customers: [] })
      }
      baseWhere.payments = { some: { tenantId, branchId } }
    }

    if (q) {
      baseWhere.OR = [
        { name: { contains: q } },
        { phone: { contains: q } },
        { cedula: { contains: q.replace(/\D/g, '') || q } },
      ]
    }

    const customers = await prisma.customer.findMany({
      where: baseWhere,
      include: {
        wallets: true,
      },
      take: 10,
      orderBy: { updatedAt: 'desc' },
    })

    return NextResponse.json({
      customers: customers.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        cedula: c.cedula || null,
        membershipActive: c.membershipActive,
        balance: c.wallets[0] ? Number(c.wallets[0].balance) : 0,
        createdAt: c.createdAt,
      })),
    })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
