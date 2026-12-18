import { prisma } from '@/lib/prisma'
import { isGymAdmin, normalizeGymRole } from '@/lib/permissions'

/**
 * Un Manager solo puede operar socios que tengan actividad (pagos) en su sede activa.
 * El Admin del gimnasio conserva acceso a todos los socios de su empresa.
 */
export async function canManagerAccessCustomer(params: {
  tenantId: string
  role: string | null | undefined
  activeBranchId: string | null | undefined
  allowedBranchIds: string[]
  customerId: string
}): Promise<boolean> {
  const { tenantId, role, activeBranchId, allowedBranchIds, customerId } = params
  if (isGymAdmin(role)) return true
  if (normalizeGymRole(role) !== 'MANAGER') return false
  if (!activeBranchId || !allowedBranchIds.includes(activeBranchId)) return false

  const count = await prisma.payment.count({
    where: {
      tenantId,
      customerId,
      branchId: activeBranchId,
    },
  })
  return count > 0
}
