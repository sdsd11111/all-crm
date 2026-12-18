-- ALLCRM · Fase 2: roles por sede (StaffBranch) y auditoria administrativa (AuditLog).
-- Migracion aditiva e idempotente. NO modifica tablas ni reglas existentes de Club.
-- No ejecutar contra produccion sin autorizacion del propietario.

CREATE TABLE IF NOT EXISTS `StaffBranch` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `staffId` VARCHAR(191) NOT NULL,
  `branchId` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `StaffBranch_staffId_branchId_key`(`staffId`, `branchId`),
  INDEX `StaffBranch_tenantId_idx`(`tenantId`),
  INDEX `StaffBranch_staffId_idx`(`staffId`),
  INDEX `StaffBranch_branchId_idx`(`branchId`),
  CONSTRAINT `StaffBranch_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `StaffBranch_staffId_fkey` FOREIGN KEY (`staffId`) REFERENCES `Staff` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `StaffBranch_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `AuditLog` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `actorType` VARCHAR(20) NOT NULL,
  `actorId` VARCHAR(191) NULL,
  `actorRole` VARCHAR(20) NOT NULL,
  `branchId` VARCHAR(191) NULL,
  `action` VARCHAR(100) NOT NULL,
  `entityType` VARCHAR(50) NULL,
  `entityId` VARCHAR(191) NULL,
  `result` VARCHAR(20) NOT NULL DEFAULT 'OK',
  `metadata` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `AuditLog_tenantId_createdAt_idx`(`tenantId`, `createdAt`),
  INDEX `AuditLog_tenantId_branchId_createdAt_idx`(`tenantId`, `branchId`, `createdAt`),
  CONSTRAINT `AuditLog_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
