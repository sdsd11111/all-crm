import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canAccessAuditLog } from '@/lib/permissions'

// GET /api/club/audit: auditoría administrativa del gimnasio (solo Admin)
export async function GET(req: Request) {
  try {
    const { tenantId, role } = await getTenantFromRequest(req)
    if (!canAccessAuditLog(role)) {
      return NextResponse.json({ error: 'No autorizado: solo el administrador' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50') || 50))
    const action = (searchParams.get('action') || '').trim()
    const branchId = (searchParams.get('branchId') || '').trim()

    const where: any = { tenantId }
    if (action) where.action = action
    if (branchId) where.branchId = branchId

    const logs = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
    })

    return NextResponse.json({ logs })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
