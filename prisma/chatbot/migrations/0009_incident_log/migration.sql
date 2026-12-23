-- Registro de incidencias del bot (guardrails, derivaciones y fallos de IA).
-- Migracion aditiva y manual.
CREATE TABLE IF NOT EXISTS `ChatbotIncidentLog` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `instanceName` VARCHAR(100) NOT NULL,
  `conversationKey` VARCHAR(64) NOT NULL,
  `remoteJid` VARCHAR(191) NOT NULL,
  `kind` VARCHAR(40) NOT NULL,
  `reason` VARCHAR(100) NOT NULL,
  `summary` TEXT NULL,
  `userMessage` TEXT NULL,
  `aiRawReply` TEXT NULL,
  `details` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `ChatbotIncidentLog_tenantId_createdAt_idx`(`tenantId`, `createdAt`),
  INDEX `ChatbotIncidentLog_conversationKey_createdAt_idx`(`conversationKey`, `createdAt`),
  INDEX `ChatbotIncidentLog_kind_idx`(`kind`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
