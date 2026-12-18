import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canManagerAccessCustomer } from '@/lib/branch-scope'
import { normalizeGymRole } from '@/lib/permissions'
import { hasAnyPanelModule } from '@/lib/panel-modules'

// GET /api/club/wallet/history?customerId=...&page=1&pageSize=20&type=ALL&dateFrom=&dateTo=
export async function GET(req: Request) {
  try {
    const { tenantId, role, branchId, allowedBranchIds, panelModules } = await getTenantFromRequest(req)
    if (!normalizeGymRole(role) || !hasAnyPanelModule(role, panelModules, ['dashboard', 'billetera'])) {
      return NextResponse.json({ error: 'No autorizado para billetera o caja' }, { status: 403 })
    }
    const { searchParams } = new URL(req.url)
    const customerId = searchParams.get('customerId')
    const page = Math.max(1, parseInt(searchParams.get('page') || '1'))
    const pageSize = Math.min(50, Math.max(5, parseInt(searchParams.get('pageSize') || '20')))
    const typeFilter = searchParams.get('type') || 'ALL' // ALL | CASHBACK_EARNED | REDEEMED
    const dateFrom = searchParams.get('dateFrom')
    const dateTo = searchParams.get('dateTo')

    if (!customerId) {
      return NextResponse.json({ error: 'customerId requerido' }, { status: 400 })
    }

    const customer = await prisma.customer.findFirst({
      where: { id: customerId, tenantId },
      include: {
        wallets: {
          where: { tenantId },
          include: { transactions: { where: { type: 'CASHBACK_FROZEN' }, take: 1, orderBy: { createdAt: 'desc' } } }
        }
      },
    })

    if (!customer) {
      return NextResponse.json({ error: 'Cliente no encontrado o no pertenece a su club' }, { status: 404 })
    }

    const allowedCustomer = await canManagerAccessCustomer({
      tenantId,
      role,
      activeBranchId: branchId,
      allowedBranchIds,
      customerId: customer.id,
    })
    if (!allowedCustomer) {
      return NextResponse.json({ error: 'No autorizado para ver socios de otra sede' }, { status: 403 })
    }

    const wallet = customer.wallets[0]

    // Construir filtros de transacciones respetando tenantId
    const txWhere: any = { walletId: wallet?.id, tenantId }
    if (typeFilter !== 'ALL') txWhere.type = typeFilter
    if (dateFrom || dateTo) {
      txWhere.createdAt = {}
      if (dateFrom) txWhere.createdAt.gte = new Date(dateFrom)
      if (dateTo) {
        const end = new Date(dateTo)
        end.setHours(23, 59, 59, 999)
        txWhere.createdAt.lte = end
      }
    }

    const totalTx = wallet?.id ? await prisma.walletTransaction.count({ where: txWhere }) : 0
    const transactions = wallet?.id
      ? await prisma.walletTransaction.findMany({
          where: txWhere,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        })
      : []

    // Pagos asociados para este cliente y tenant
    const payments = await prisma.payment.findMany({
      where: { customerId, tenantId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    })

    return NextResponse.json({
      customer: {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
        balance: Number(wallet?.balance || 0),
        archivedBalance: Number(wallet?.cashbackFrozenBalance || 0),
        membershipActive: customer.membershipActive,
        membershipExpiry: customer.membershipExpiry,
      },
      transactions: transactions.map((t) => ({
        id: t.id,
        type: t.type,
        amount: Number(t.amount),
        description: t.description || 'Movimiento de saldo',
        createdAt: t.createdAt,
      })),
      pagination: {
        page,
        pageSize,
        total: totalTx,
        pages: Math.ceil(totalTx / pageSize),
      },
      payments: payments.map((p) => ({
        id: p.id,
        type: p.type,
        amount: Number(p.amount),
        cashbackAmt: Number(p.cashbackAmt),
        status: p.status,
        description: p.description,
        createdAt: p.createdAt,
      })),
    })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
