-- Banco elegido para transferencia en borrador y solicitud de pre-inscripcion.
-- Migracion aditiva e idempotente (evita fallar si las columnas ya existen).
SET @has_bank_draft := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ChatbotEnrollmentDraft' AND COLUMN_NAME = 'bankName');
SET @sql := IF(@has_bank_draft = 0, 'ALTER TABLE `ChatbotEnrollmentDraft` ADD COLUMN `bankName` VARCHAR(100) NULL', 'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_bank_req := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ChatbotEnrollmentRequest' AND COLUMN_NAME = 'bankName');
SET @sql := IF(@has_bank_req = 0, 'ALTER TABLE `ChatbotEnrollmentRequest` ADD COLUMN `bankName` VARCHAR(100) NULL', 'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
