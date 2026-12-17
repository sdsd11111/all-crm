-- ALLCRM · chatbot SaaS: entrada, agrupación, conversación y salida.
-- Migración aditiva y manual. NO ejecutar contra producción sin autorización.

CREATE TABLE IF NOT EXISTS `ChatbotInboundEvent` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `instanceName` VARCHAR(100) NOT NULL,
  `messageId` VARCHAR(191) NOT NULL,
  `conversationKey` VARCHAR(64) NOT NULL,
  `remoteJid` VARCHAR(191) NOT NULL,
  `route` VARCHAR(30) NOT NULL,
  `text` TEXT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'RECEIVED',
  `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `processedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ChatbotInboundEvent_tenantId_instanceName_messageId_key`(`tenantId`, `instanceName`, `messageId`),
  INDEX `ChatbotInboundEvent_tenantId_conversationKey_receivedAt_idx`(`tenantId`, `conversationKey`, `receivedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ChatbotBatch` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `instanceName` VARCHAR(100) NOT NULL,
  `conversationKey` VARCHAR(64) NOT NULL,
  `remoteJid` VARCHAR(191) NOT NULL,
  `parts` JSON NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  `activationVersion` INTEGER NOT NULL,
  `startedAt` DATETIME(3) NOT NULL,
  `dueAt` DATETIME(3) NOT NULL,
  `maxWaitAt` DATETIME(3) NOT NULL,
  `lockedAt` DATETIME(3) NULL,
  `lockedBy` VARCHAR(100) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ChatbotBatch_tenantId_instanceName_conversationKey_key`(`tenantId`, `instanceName`, `conversationKey`),
  INDEX `ChatbotBatch_status_dueAt_idx`(`status`, `dueAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ChatbotConversation` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `instanceName` VARCHAR(100) NOT NULL,
  `conversationKey` VARCHAR(64) NOT NULL,
  `remoteJid` VARCHAR(191) NOT NULL,
  `controlMode` VARCHAR(20) NOT NULL DEFAULT 'BOT',
  `sessionVersion` INTEGER NOT NULL DEFAULT 1,
  `history` JSON NOT NULL,
  `lastCommercialInboundAt` DATETIME(3) NULL,
  `expiresAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ChatbotConversation_tenantId_instanceName_conversationKey_key`(`tenantId`, `instanceName`, `conversationKey`),
  INDEX `ChatbotConversation_expiresAt_idx`(`expiresAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ChatbotOutbox` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `instanceName` VARCHAR(100) NOT NULL,
  `conversationKey` VARCHAR(64) NOT NULL,
  `remoteJid` VARCHAR(191) NOT NULL,
  `text` TEXT NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  `idempotencyKey` VARCHAR(64) NOT NULL,
  `evolutionMessageId` VARCHAR(191) NULL,
  `attempts` INTEGER NOT NULL DEFAULT 0,
  `lastError` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ChatbotOutbox_idempotencyKey_key`(`idempotencyKey`),
  INDEX `ChatbotOutbox_status_createdAt_idx`(`status`, `createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
