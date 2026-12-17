import { PrismaClient as ChatbotPrismaClient } from '@/lib/generated/chatbot-client'
import { ChatbotHttpError } from './errors'

const globalForChatbot = globalThis as unknown as {
  chatbotPrisma: ChatbotPrismaClient | undefined
}

export function getChatbotDb(): ChatbotPrismaClient {
  if (!process.env.CHATBOT_DATABASE_URL) {
    throw new ChatbotHttpError(503, 'Base privada del chatbot no configurada')
  }
  if (!globalForChatbot.chatbotPrisma) {
    globalForChatbot.chatbotPrisma = new ChatbotPrismaClient()
  }
  return globalForChatbot.chatbotPrisma
}
