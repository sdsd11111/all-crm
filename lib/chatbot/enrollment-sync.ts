import { prisma } from '@/lib/prisma'
import type { EnrollmentCustomerSyncInput } from './enrollment'

/**
 * Devuelve true si la cédula ya pertenece a otro Customer de la misma empresa
 * (con un número de teléfono distinto).
 */
export async function isCedulaTakenByOther(
  tenantId: string,
  phone: string,
  cedula: string
): Promise<boolean> {
  try {
    const other = await prisma.customer.findFirst({
      where: { tenantId, cedula, NOT: { phone } },
      select: { id: true },
    })
    return Boolean(other)
  } catch {
    return false
  }
}

/**
 * Crea/actualiza el Customer compartido con Club para que la pre-inscripción
 * quede reconocida en ambos sistemas.
 */
export async function syncEnrollmentCustomer({
  tenantId,
  phone: customerPhone,
  nombres,
  apellidos,
  cedula,
}: EnrollmentCustomerSyncInput): Promise<{ ok: boolean }> {
  try {
    const fullName = `${nombres} ${apellidos}`.replace(/\s+/g, ' ').trim().slice(0, 100)
    const existing = await prisma.customer.findFirst({
      where: { tenantId, phone: customerPhone },
      select: { id: true, cedula: true },
    })
    if (existing) {
      const existingCedula = String(existing.cedula || '').replace(/\D/g, '')
      if (existingCedula && existingCedula !== cedula) return { ok: false }
      const duplicate = await prisma.customer.findFirst({
        where: { tenantId, cedula, NOT: { id: existing.id } },
        select: { id: true },
      })
      if (duplicate) return { ok: false }
      await prisma.customer.update({
        where: { id: existing.id },
        data: { name: fullName, cedula, isLead: false, leadSource: null },
      })
      return { ok: true }
    }
    const duplicate = await prisma.customer.findFirst({
      where: { tenantId, cedula },
      select: { id: true },
    })
    if (duplicate) return { ok: false }
    await prisma.customer.create({
      data: {
        tenantId,
        name: fullName,
        phone: customerPhone,
        cedula,
        isLead: false,
        leadSource: null,
        wallets: { create: { tenantId, balance: 0 } },
      },
    })
    return { ok: true }
  } catch (error) {
    console.error(
      'No se pudo sincronizar el cliente de la pre-inscripción:',
      (error as Error).message
    )
    return { ok: false }
  }
}
