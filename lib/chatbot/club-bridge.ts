import { prisma } from '@/lib/prisma'

export type ReadOnlyCustomer = {
  id: string
  name: string
  cedula: string | null
  branch: { id: string; name: string; code: string } | null
  membershipActive: boolean
  membershipExpiry: Date | null
  wallet: { balance: number; frozen: boolean } | null
}

/**
 * Puente de lectura hacia Club.
 * El chatbot reconoce al socio por su número dentro de la misma empresa y usa
 * como referencia la sede de su último pago. No modifica pagos, membresías ni
 * billeteras; solo puede crear un lead (nombre + teléfono, sin cédula) cuando
 * un número nuevo escribe al bot.
 */
export async function createLeadCustomerIfMissing(input: {
  tenantId: string
  phone: string
  name?: string | null
}): Promise<{ id: string; created: boolean }> {
  if (!input.phone) throw new Error('Teléfono requerido para lead')
  const existing = await prisma.customer.findFirst({
    where: { tenantId: input.tenantId, phone: input.phone },
    select: { id: true },
  })
  if (existing) return { id: existing.id, created: false }

  const cleanName = String(input.name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
  const name = cleanName.length >= 2 ? cleanName : 'Posible cliente'
  try {
    const created = await prisma.customer.create({
      data: {
        tenantId: input.tenantId,
        name,
        phone: input.phone,
        isLead: true,
        leadSource: 'CHATBOT',
        wallets: { create: { tenantId: input.tenantId, balance: 0 } },
      },
      select: { id: true },
    })
    return { id: created.id, created: true }
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') {
      const raced = await prisma.customer.findFirst({
        where: { tenantId: input.tenantId, phone: input.phone },
        select: { id: true },
      })
      if (raced) return { id: raced.id, created: false }
    }
    throw error
  }
}
export async function lookupCustomerReadOnly(tenantId: string, phone: string): Promise<ReadOnlyCustomer | null> {
  if (!phone) return null
  const customer = await prisma.customer.findFirst({
    where: { tenantId, phone },
    select: {
      id: true,
      name: true,
      cedula: true,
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
    cedula: customer.cedula ?? null,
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
