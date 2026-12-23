import { getChatbotDb } from './db'
import { CHATBOT_POLICY } from './config'

export type PurgeExpiredResult = { deletedConversations: number; deletedIncidentLogs: number }

type PurgeDb = Pick<ReturnType<typeof getChatbotDb>, 'chatbotConversation'> &
  Partial<Pick<ReturnType<typeof getChatbotDb>, 'chatbotIncidentLog'>>

/**
 * Purga física de conversaciones vencidas (memoria comercial de 720 h) y de los
 * registros de incidencias del bot con la misma retención. No toca Club,
 * auditoría ni expedientes de privacidad (que no tienen expiresAt).
 */
export async function purgeExpiredConversations(
  now: Date = new Date(),
  db: PurgeDb = getChatbotDb()
): Promise<PurgeExpiredResult> {
  const result = await db.chatbotConversation.deleteMany({
    where: { expiresAt: { not: null, lte: now } },
  })
  const incidentCutoff = new Date(now.getTime() - CHATBOT_POLICY.memoryMs)
  const incidents = db.chatbotIncidentLog
    ? await db.chatbotIncidentLog.deleteMany({ where: { createdAt: { lte: incidentCutoff } } })
    : { count: 0 }
  return { deletedConversations: result.count, deletedIncidentLogs: incidents.count }
}
