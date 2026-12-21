-- ALLCRM · chatbot SaaS: resumen estructurado (LLM2) de la conversación.
-- Migración aditiva y manual. NO ejecutar contra producción sin autorización.

ALTER TABLE `ChatbotConversation`
  ADD COLUMN IF NOT EXISTS `summary` JSON NULL,
  ADD COLUMN IF NOT EXISTS `summaryUpdatedAt` DATETIME(3) NULL;
