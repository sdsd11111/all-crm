-- ALLCRM · chatbot SaaS: información general aprobada por empresa.
-- Migración aditiva e idempotente. No contiene precios ni horarios oficiales.
ALTER TABLE `ChatbotSettings` ADD COLUMN IF NOT EXISTS `generalInfo` JSON NULL;
