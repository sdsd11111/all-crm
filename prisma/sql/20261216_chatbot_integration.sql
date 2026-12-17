-- ALLCRM · plano de control del chatbot SaaS.
-- Migración aditiva y manual. NO ejecutar contra producción sin autorización.
-- No modifica tablas ni reglas existentes de Club.

CREATE TABLE IF NOT EXISTS `ChatbotIntegration` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `evolutionInstanceName` VARCHAR(100) NOT NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `textEnabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `audioEnabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `imageEnabled` BOOLEAN NOT NULL DEFAULT FALSE,
  `activationVersion` INTEGER NOT NULL DEFAULT 1,
  `apiKeyHash` VARCHAR(64) NULL,
  `apiKeyLast4` VARCHAR(4) NULL,
  `apiKeyRotatedAt` DATETIME(3) NULL,
  `activatedAt` DATETIME(3) NULL,
  `activatedBy` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ChatbotIntegration_evolutionInstanceName_key`(`evolutionInstanceName`),
  UNIQUE INDEX `ChatbotIntegration_apiKeyHash_key`(`apiKeyHash`),
  UNIQUE INDEX `ChatbotIntegration_tenantId_evolutionInstanceName_key`(`tenantId`, `evolutionInstanceName`),
  INDEX `ChatbotIntegration_tenantId_idx`(`tenantId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ChatbotAuditEvent` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `actorAdminId` VARCHAR(191) NULL,
  `action` VARCHAR(100) NOT NULL,
  `detail` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `ChatbotAuditEvent_tenantId_idx`(`tenantId`),
  INDEX `ChatbotAuditEvent_createdAt_idx`(`createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
