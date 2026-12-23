-- Estado por conversación para no repetir la oferta/muestra de promociones.
ALTER TABLE `ChatbotConversation`
  ADD COLUMN IF NOT EXISTS `promotionOfferSentAt` DATETIME(3) NULL,
  ADD COLUMN IF NOT EXISTS `promotionsShownAt` DATETIME(3) NULL;
