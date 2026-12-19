-- ALLCRM · chatbot SaaS: marca técnica de aviso de privacidad enviado una sola vez.
-- Migración aditiva y manual. NO ejecutar contra producción sin autorización.
-- No guarda nombre, teléfono ni token en claro; solo el hash del token.

CREATE TABLE IF NOT EXISTS `ChatbotPrivacyNotice` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `customerId` VARCHAR(191) NOT NULL,
  `tokenHash` VARCHAR(64) NOT NULL,
  `sentAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ChatbotPrivacyNotice_tokenHash_key`(`tokenHash`),
  UNIQUE INDEX `ChatbotPrivacyNotice_tenantId_customerId_key`(`tenantId`, `customerId`),
  INDEX `ChatbotPrivacyNotice_tenantId_idx`(`tenantId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
