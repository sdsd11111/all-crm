import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { isGymAdmin, normalizeGymRole } from '@/lib/permissions'
import { hasAnyPanelModule } from '@/lib/panel-modules'

// GET /api/club/wallet/audit: métricas de billetera y socios con saldo
export async function GET(req: Request) {
  try {
    const { tenantId, role, branchId, allowedBranchIds, panelModules } = await getTenantFromRequest(req)
    if (!normalizeGymRole(role) || !hasAnyPanelModule(role, panelModules, ['dashboard', 'billetera'])) {
      return NextResponse.json({ error: 'No autorizado para billetera o caja' }, { status: 403 })
    }

    const allWallets = await prisma.wallet.findMany({
      where: { tenantId },
      include: { customer: true },
    })

    const allTransactions = await prisma.walletTransaction.findMany({
      where: { tenantId },
    })

    // Socios que han operado (pagado) en la sede activa
    let branchCustomerIds: string[] | null = null
    if (branchId) {
      const branchPayments = await prisma.payment.findMany({
        where: { tenantId, branchId },
        select: { customerId: true },
        distinct: ['customerId'],
      })
      branchCustomerIds = branchPayments.map((p) => p.customerId)
    }

    const isAdmin = isGymAdmin(role)
    let metricWallets = allWallets
    let metricTransactions = allTransactions

    if (!isAdmin) {
      if (!branchId || !allowedBranchIds.includes(branchId)) {
        return NextResponse.json({ error: 'No autorizado para operar esta sede' }, { status: 403 })
      }
      const allowedIds = new Set(branchCustomerIds ?? [])
      metricWallets = allWallets.filter((w) => allowedIds.has(w.customerId))
      const metricWalletIds = new Set(metricWallets.map((w) => w.id))
      metricTransactions = allTransactions.filter((t) => metricWalletIds.has(t.walletId))
    }

    const totalBalance = metricWallets.reduce((acc, curr) => acc + Number(curr.balance), 0)
    const redeemed = metricTransactions
      .filter((t) => t.type === 'REDEEMED')
      .reduce((acc, curr) => acc + Number(curr.amount), 0)

    const filteredWallets = branchCustomerIds !== null
      ? allWallets.filter((w) => branchCustomerIds!.includes(w.customerId))
      : allWallets

    const now = new Date()
    const customers = filteredWallets.map((w) => {
      const expiry = w.customer.membershipExpiry ? new Date(w.customer.membershipExpiry) : null
      const cashbackDeadline = expiry ? new Date(expiry.getTime() + 30 * 24 * 60 * 60 * 1000) : null

      const activeBalance = Number(w.balance)
      const archivedBalance = Number(w.cashbackFrozenBalance || 0)

      let cashbackStatus: 'ACTIVE' | 'GRACE_PERIOD' | 'EXPIRED' = 'ACTIVE'
      let daysRemaining = null

      if (cashbackDeadline) {
        const diffMs = cashbackDeadline.getTime() - now.getTime()
        daysRemaining = Math.ceil(diffMs / (1000 * 60 * 60 * 24))
        if (daysRemaining <= 0) {
          cashbackStatus = 'EXPIRED'
        } else if (expiry && now > expiry) {
          cashbackStatus = 'GRACE_PERIOD'
        } else {
          cashbackStatus = 'ACTIVE'
        }
      }

      return {
        id: w.customer.id,
        name: w.customer.name,
        phone: w.customer.phone,
        balance: activeBalance,
        archivedBalance,
        membershipExpiry: expiry,
        cashbackDeadline,
        cashbackStatus,
        daysRemaining,
      }
    })

    return NextResponse.json({
      totalBalance: Number(totalBalance.toFixed(2)),
      redeemed: Number(redeemed.toFixed(2)),
      customers,
    })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
