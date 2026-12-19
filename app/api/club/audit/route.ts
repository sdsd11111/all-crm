import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canAccessAuditLog } from '@/lib/permissions'

const KNOWN_AUDIT_ACTIONS = [
  'AUTH_LOGIN',
  'PAYMENT_APPROVE',
  'PAYMENT_REJECT',
  'WALLET_REDEEM',
  'FRIEND_PASS_REDEEM',
  'BRANCH_SWITCH',
  'BRANCH_CREATE',
  'PLAN_CREATE',
  'PLAN_UPDATE',
  'PLAN_DELETE',
  'CONFIG_UPDATE',
  'STAFF_CREATE',
  'STAFF_UPDATE',
  'STAFF_DEACTIVATE',
  'COACH_CREATE',
  'COACH_UPDATE',
  'COACH_DELETE',
  'WEBHOOK_SETUP',
  'WHATSAPP_LOGOUT',
]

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
    const actorKey = (searchParams.get('actorKey') || '').trim()
    const dateFrom = (searchParams.get('dateFrom') || '').trim()
    const dateTo = (searchParams.get('dateTo') || '').trim()

    const where: any = { tenantId }
    if (action) where.action = action
    if (branchId) where.branchId = branchId
    if (actorKey) {
      if (actorKey === 'OWNER') {
        where.actorType = 'OWNER'
      } else {
        where.actorId = actorKey
      }
    }
    const createdAtFilter: any = {}
    if (dateFrom) {
      const start = new Date(`${dateFrom}T00:00:00`)
      if (!Number.isNaN(start.getTime())) createdAtFilter.gte = start
    }
    if (dateTo) {
      const end = new Date(`${dateTo}T23:59:59.999`)
      if (!Number.isNaN(end.getTime())) createdAtFilter.lte = end
    }
    if (Object.keys(createdAtFilter).length > 0) where.createdAt = createdAtFilter

    const [logs, staffUsers, branches, actionRows] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      prisma.staff.findMany({
        where: { tenantId, username: { not: null } },
        select: { id: true, name: true, username: true },
        orderBy: { name: 'asc' },
      }),
      prisma.branch.findMany({
        where: { tenantId },
        select: { id: true, name: true },
      }),
      prisma.auditLog.findMany({
        where: { tenantId },
        distinct: ['action'],
        select: { action: true },
      }),
    ])

    const staffMap = new Map(staffUsers.map((staff) => [staff.id, staff]))
    const branchMap = new Map(branches.map((branch) => [branch.id, branch.name]))

    return NextResponse.json({
      logs: logs.map((log) => {
        const staff = log.actorId ? staffMap.get(log.actorId) : null
        return {
          ...log,
          actorName:
            log.actorType === 'OWNER'
              ? 'Administrador'
              : staff?.name || (log.actorId ? 'Usuario' : log.actorRole),
          actorUsername: staff?.username || null,
          branchName: log.branchId ? branchMap.get(log.branchId) || null : null,
        }
      }),
      actors: [
        { key: 'OWNER', name: 'Administrador', role: 'OWNER', username: null },
        ...staffUsers.map((staff) => ({
          key: staff.id,
          name: staff.name,
          role: 'MANAGER',
          username: staff.username,
        })),
      ],
      actions: Array.from(
        new Set([...KNOWN_AUDIT_ACTIONS, ...actionRows.map((row) => row.action)])
      ),
      branches: branches.map((branch) => ({ id: branch.id, name: branch.name })),
    })
  } catch (error: any) {
    if (error?.code === 'P2021' || error?.code === 'P2022') {
      return NextResponse.json(
        { error: 'Falta aplicar la migración local de auditoría (ejecuta: npm run roles:migrate).' },
        { status: 409 }
      )
    }
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
