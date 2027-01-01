-- Avisos de derivación enviados a recepción y respuesta de la persona avisada.
-- Migración aditiva e idempotente.
CREATE TABLE IF NOT EXISTS `ChatbotStaffNotice` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `branchId` VARCHAR(191) NULL,
  `branchName` VARCHAR(120) NOT NULL,
  `staffName` VARCHAR(120) NULL,
  `staffPhone` VARCHAR(20) NOT NULL,
  `customerName` VARCHAR(160) NULL,
  `customerPhone` VARCHAR(20) NOT NULL,
  `mode` VARCHAR(30) NOT NULL,
  `status` VARCHAR(20) NOT NULL,
  `error` TEXT NULL,
  `sentAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `answeredAt` DATETIME(3) NULL,
  `responseSeconds` INTEGER NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `ChatbotStaffNotice_tenantId_sentAt_idx`(`tenantId`, `sentAt`),
  INDEX `ChatbotStaffNotice_staffPhone_answeredAt_idx`(`staffPhone`, `answeredAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
