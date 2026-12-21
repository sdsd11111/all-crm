import { getChatbotDb } from './db'

export type PurgeExpiredResult = { deletedConversations: number }

/**
 * Purga física de conversaciones vencidas (memoria comercial de 720 h).
 * Solo borra ChatbotConversation con expiresAt <= ahora; no toca Club,
 * auditoría ni expedientes de privacidad (que no tienen expiresAt).
 */
export async function purgeExpiredConversations(
  now: Date = new Date(),
  db: Pick<ReturnType<typeof getChatbotDb>, 'chatbotConversation'> = getChatbotDb()
): Promise<PurgeExpiredResult> {
  const result = await db.chatbotConversation.deleteMany({
    where: { expiresAt: { not: null, lte: now } },
  })
  return { deletedConversations: result.count }
}
