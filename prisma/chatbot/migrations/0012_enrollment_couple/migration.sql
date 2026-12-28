-- Pre-inscripcion de planes de pareja (2 personas): datos de la segunda persona en borrador y solicitud.
-- Migracion aditiva e idempotente (evita fallar si las columnas ya existen).
SET @has_partner := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ChatbotEnrollmentDraft' AND COLUMN_NAME = 'partnerNombres');
SET @sql := IF(@has_partner = 0, 'ALTER TABLE `ChatbotEnrollmentDraft` ADD COLUMN `partnerNombres` VARCHAR(191) NULL, ADD COLUMN `partnerApellidos` VARCHAR(191) NULL, ADD COLUMN `partnerCedula` VARCHAR(20) NULL', 'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_partner_req := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ChatbotEnrollmentRequest' AND COLUMN_NAME = 'partnerNombres');
SET @sql := IF(@has_partner_req = 0, 'ALTER TABLE `ChatbotEnrollmentRequest` ADD COLUMN `partnerNombres` VARCHAR(191) NULL, ADD COLUMN `partnerApellidos` VARCHAR(191) NULL, ADD COLUMN `partnerCedula` VARCHAR(20) NULL', 'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
