import { createHmac } from 'node:crypto'

function conversationSecret(): string {
  const secret = process.env.CHATBOT_CONVERSATION_SECRET?.trim()
  if (!secret || secret.length < 32) {
    throw new Error('CHATBOT_CONVERSATION_SECRET no configurado (mínimo 32 caracteres)')
  }
  return secret
}

export function buildConversationKey(tenantId: string, instanceName: string, phone: string): string {
  return createHmac('sha256', conversationSecret())
    .update(JSON.stringify([tenantId, instanceName, phone]))
    .digest('hex')
}
