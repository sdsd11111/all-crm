-- Pre-inscripcion guiada por WhatsApp: borrador de conversacion y solicitud para recepcion.
-- Migracion aditiva y manual. No modifica tablas existentes ni Club.
CREATE TABLE IF NOT EXISTS `ChatbotEnrollmentDraft` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `instanceName` VARCHAR(100) NOT NULL,
  `conversationKey` VARCHAR(64) NOT NULL,
  `step` VARCHAR(20) NOT NULL,
  `branchId` VARCHAR(191) NULL,
  `branchName` VARCHAR(191) NULL,
  `planId` VARCHAR(191) NULL,
  `planName` VARCHAR(191) NULL,
  `planPrice` VARCHAR(20) NULL,
  `planDurationDays` INT NULL,
  `nombres` VARCHAR(191) NULL,
  `apellidos` VARCHAR(191) NULL,
  `cedula` VARCHAR(20) NULL,
  `paymentMethod` VARCHAR(20) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `ChatbotEnrollmentDraft_tenantId_conversationKey_key`(`tenantId`, `conversationKey`),
  INDEX `ChatbotEnrollmentDraft_tenantId_idx`(`tenantId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ChatbotEnrollmentRequest` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `instanceName` VARCHAR(100) NOT NULL,
  `conversationKey` VARCHAR(64) NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `branchId` VARCHAR(191) NOT NULL,
  `branchName` VARCHAR(191) NOT NULL,
  `planId` VARCHAR(191) NOT NULL,
  `planName` VARCHAR(191) NOT NULL,
  `planPrice` VARCHAR(20) NOT NULL,
  `planDurationDays` INT NOT NULL,
  `nombres` VARCHAR(191) NOT NULL,
  `apellidos` VARCHAR(191) NOT NULL,
  `cedula` VARCHAR(20) NOT NULL,
  `paymentMethod` VARCHAR(20) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `ChatbotEnrollmentRequest_tenantId_createdAt_idx`(`tenantId`, `createdAt`),
  INDEX `ChatbotEnrollmentRequest_tenantId_cedula_idx`(`tenantId`, `cedula`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
