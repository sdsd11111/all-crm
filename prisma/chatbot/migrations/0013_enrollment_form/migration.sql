-- Enlace personal del formulario web de pre-inscripcion abierto desde WhatsApp.
-- Migracion aditiva y manual. Guarda solo el hash del token, nunca el token en claro.
CREATE TABLE IF NOT EXISTS `ChatbotEnrollmentFormLink` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `instanceName` VARCHAR(100) NOT NULL,
  `conversationKey` VARCHAR(64) NOT NULL,
  `remoteJid` VARCHAR(191) NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `tokenHash` VARCHAR(64) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'OPEN',
  `expiresAt` DATETIME(3) NOT NULL,
  `submittedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `ChatbotEnrollmentFormLink_tokenHash_key`(`tokenHash`),
  INDEX `ChatbotEnrollmentFormLink_tenantId_conversationKey_idx`(`tenantId`, `conversationKey`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
