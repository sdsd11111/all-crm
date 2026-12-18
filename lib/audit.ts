import { prisma } from '@/lib/prisma'
import { sanitizeAuditMetadata } from './audit-sanitize'

export type AuditActor = {
  type: 'OWNER' | 'MANAGER' | 'SYSTEM'
  id?: string | null
  role: string
}

export type RecordAuditInput = {
  tenantId: string
  actor: AuditActor
  branchId?: string | null
  action: string
  entityType?: string | null
  entityId?: string | null
  result?: 'OK' | 'DENIED' | 'ERROR'
  metadata?: Record<string, unknown> | null
}

/**
 * Registra un evento de auditoria administrativa. Es best-effort: un fallo
 * del registro no debe tumbar la operacion principal ni loguear datos sensibles.
 */
export async function recordAudit(input: RecordAuditInput): Promise<void> {
  try {
    const metadata = sanitizeAuditMetadata(input.metadata)
    await prisma.auditLog.create({
      data: {
        tenantId: input.tenantId,
        actorType: input.actor.type,
        actorId: input.actor.id ?? null,
        actorRole: input.actor.role,
        branchId: input.branchId ?? null,
        action: input.action,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        result: input.result ?? 'OK',
        metadata: metadata ? (metadata as any) : undefined,
      },
    })
  } catch (error) {
    console.error('[audit] no se pudo registrar evento:', (error as Error).message)
  }
}
