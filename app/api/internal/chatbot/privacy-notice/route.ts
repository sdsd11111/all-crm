import { prisma } from '@/lib/prisma'
import { authenticateChatbotRequest } from '@/lib/chatbot/auth'
import { getChatbotDb } from '@/lib/chatbot/db'
import { ChatbotHttpError } from '@/lib/chatbot/errors'
import { chatbotErrorResponse, chatbotJson } from '@/lib/chatbot/http'
import { hashPrivacyToken } from '@/lib/chatbot/privacy-notice'

export const dynamic = 'force-dynamic'

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/

export async function GET(req: Request) {
  try {
    const { tenant } = await authenticateChatbotRequest(req)
    const token = new URL(req.url).searchParams.get('t')?.trim() || ''
    if (!TOKEN_PATTERN.test(token)) {
      throw new ChatbotHttpError(400, 'Enlace de privacidad inválido')
    }

    const db = getChatbotDb()
    const record = await db.chatbotPrivacyNotice.findUnique({
      where: { tokenHash: hashPrivacyToken(token) },
      select: { tenantId: true, customerId: true, sentAt: true },
    })
    if (!record || record.tenantId !== tenant.id) {
      throw new ChatbotHttpError(404, 'Enlace de privacidad inválido o no disponible')
    }

    const customer = await prisma.customer.findFirst({
      where: { id: record.customerId, tenantId: tenant.id },
      select: { id: true, name: true, phone: true },
    })
    if (!customer) {
      throw new ChatbotHttpError(404, 'Enlace de privacidad inválido o no disponible')
    }

    return chatbotJson({
      success: true,
      tenant: { id: tenant.id, name: tenant.name },
      customer: { id: customer.id, name: customer.name, phone: customer.phone },
      noticeSentAt: record.sentAt,
    })
  } catch (error) {
    return chatbotErrorResponse(error)
  }
}
