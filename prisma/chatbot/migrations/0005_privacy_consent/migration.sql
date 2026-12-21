-- ALLCRM · chatbot SaaS: estado de consentimiento de privacidad del cliente.
-- Migración aditiva y manual. NO ejecutar contra producción sin autorización.
-- Opción B: una aceptación por cliente vale hasta que el cliente la retire.

ALTER TABLE `ChatbotPrivacyNotice`
  ADD COLUMN IF NOT EXISTS `status` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS `noticeVersion` INT NULL,
  ADD COLUMN IF NOT EXISTS `respondedAt` DATETIME(3) NULL,
  ADD COLUMN IF NOT EXISTS `withdrawnAt` DATETIME(3) NULL,
  ADD COLUMN IF NOT EXISTS `pendingMessage` TEXT NULL,
  ADD COLUMN IF NOT EXISTS `pendingMessageAt` DATETIME(3) NULL;

CREATE INDEX IF NOT EXISTS `ChatbotPrivacyNotice_status_idx` ON `ChatbotPrivacyNotice` (`status`);
