import { prisma } from '@/lib/prisma'

export type ReadOnlyCustomer = {
  id: string
  name: string
  branch: { id: string; name: string; code: string } | null
  membershipActive: boolean
  membershipExpiry: Date | null
  wallet: { balance: number; frozen: boolean } | null
}

/**
 * Puente de solo lectura hacia Club.
 * El chatbot puede reconocer al socio por su número dentro de la misma empresa
 * y usar como referencia la sede de su último pago, pero nunca crea ni modifica
 * Customer, Wallet, Payment u otros registros de Club.
 */
export async function lookupCustomerReadOnly(tenantId: string, phone: string): Promise<ReadOnlyCustomer | null> {
  if (!phone) return null
  const customer = await prisma.customer.findFirst({
    where: { tenantId, phone },
    select: {
      id: true,
      name: true,
      membershipActive: true,
      membershipExpiry: true,
      wallets: {
        where: { tenantId },
        take: 1,
        select: { balance: true, cashbackFrozenAt: true },
      },
      payments: {
        where: { branchId: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          status: true,
          branch: { select: { id: true, name: true, code: true } },
        },
      },
    },
  })
  if (!customer) return null
  const payment = customer.payments.find((item) => item.status === 'APPROVED') ?? customer.payments[0]
  const walletRow = customer.wallets[0]
  const balance = walletRow ? Number(walletRow.balance) : 0
  return {
    id: customer.id,
    name: customer.name,
    branch: payment?.branch ?? null,
    membershipActive: customer.membershipActive,
    membershipExpiry: customer.membershipExpiry,
    wallet: walletRow
      ? { balance: Number.isFinite(balance) ? balance : 0, frozen: Boolean(walletRow.cashbackFrozenAt) }
      : null,
  }
}

export async function hasActiveClubStateReadOnly(tenantId: string, phone: string, now = new Date()): Promise<boolean> {
  const pending = await prisma.qrToken.findFirst({
    where: {
      tenantId,
      expiresAt: { gt: now },
      OR: [
        { token: { startsWith: `NAME_${phone}|` } },
        { token: { startsWith: `CEDULA_${phone}|` } },
        { token: { startsWith: `BRANCH_SEL_${phone}|` } },
        { token: { startsWith: `EVAL_COACH_SEL_${phone}` } },
        { token: { startsWith: `EVAL_STARS_${phone}` } },
        { token: { startsWith: `EVAL_COMMENT_${phone}` } },
        { token: { startsWith: `PLAN_SEL_${phone}` } },
      ],
    },
    select: { id: true },
  })
  return Boolean(pending)
}

export async function getActiveClubStateTypesReadOnly(
  tenantId: string,
  phone: string,
  now = new Date()
): Promise<string[]> {
  const rows = await prisma.qrToken.findMany({
    where: {
      tenantId,
      expiresAt: { gt: now },
      OR: [
        { token: { startsWith: `NAME_${phone}|` } },
        { token: { startsWith: `CEDULA_${phone}|` } },
        { token: { startsWith: `BRANCH_SEL_${phone}|` } },
        { token: { startsWith: `EVAL_COACH_SEL_${phone}` } },
        { token: { startsWith: `EVAL_STARS_${phone}` } },
        { token: { startsWith: `EVAL_COMMENT_${phone}` } },
        { token: { startsWith: `PLAN_SEL_${phone}` } },
      ],
    },
    select: { type: true },
  })
  return rows.map((row) => row.type)
}
