-- Base privada del chatbot (CHATBOT_DATABASE_URL).
-- Migración aditiva y manual. NO ejecutar contra producción sin autorización.
-- Contiene solo configuración comercial complementaria por sede.
-- No contiene precios oficiales, personalidad de IA ni expedientes de privacidad.

CREATE TABLE IF NOT EXISTS `ChatbotSettings` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `branches` JSON NOT NULL,
  `version` INTEGER NOT NULL DEFAULT 1,
  `updatedBy` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ChatbotSettings_tenantId_key`(`tenantId`),
  INDEX `ChatbotSettings_tenantId_idx`(`tenantId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
