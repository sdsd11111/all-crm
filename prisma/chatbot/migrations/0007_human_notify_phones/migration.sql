-- ALLCRM · chatbot SaaS: números de aviso para derivaciones a humano.
-- Migración aditiva y manual. NO ejecutar contra producción sin autorización.

ALTER TABLE `ChatbotSettings`
  ADD COLUMN IF NOT EXISTS `humanNotifyPhones` JSON NULL;

-- Número de aviso inicial para el tenant demo FitZone Demo (Titanus Gym de prueba).
UPDATE `ChatbotSettings`
SET `humanNotifyPhones` = JSON_ARRAY('593963410409')
WHERE `humanNotifyPhones` IS NULL
  AND `tenantId` IN (SELECT `id` FROM `Tenant` WHERE `slug` = 'fitzone-demo');
