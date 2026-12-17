import crypto from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { ChatbotHttpError } from './errors'

export type AuthenticatedChatbot = {
  integration: {
    id: string
    tenantId: string
    evolutionInstanceName: string
    enabled: boolean
    textEnabled: boolean
    audioEnabled: boolean
    imageEnabled: boolean
    activationVersion: number
    apiKeyLast4: string | null
    activatedAt: Date | null
    activatedBy: string | null
  }
  tenant: {
    id: string
    name: string
    slug: string
    currency: string
    evolutionInstanceName: string | null
  }
}

export function hashChatbotApiKey(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex')
}

export function generateChatbotApiKey(): { raw: string; hash: string; last4: string } {
  const raw = `cbt_${crypto.randomBytes(32).toString('base64url')}`
  return {
    raw,
    hash: hashChatbotApiKey(raw),
    last4: raw.slice(-4),
  }
}

export function readBearerToken(req: Request): string | null {
  const header = req.headers.get('authorization')
  if (!header || !header.startsWith('Bearer ')) return null
  const token = header.slice(7).trim()
  return token || null
}

export async function authenticateChatbotRequest(req: Request): Promise<AuthenticatedChatbot> {
  const raw = readBearerToken(req)
  if (!raw || raw.length < 32 || raw.length > 256) {
    throw new ChatbotHttpError(401, 'Credencial de chatbot inválida')
  }

  const integration = await prisma.chatbotIntegration.findUnique({
    where: { apiKeyHash: hashChatbotApiKey(raw) },
  })
  if (!integration) {
    throw new ChatbotHttpError(401, 'Credencial de chatbot inválida')
  }

  const tenant = await prisma.tenant.findFirst({
    where: { id: integration.tenantId, isActive: true },
    select: {
      id: true,
      name: true,
      slug: true,
      currency: true,
      evolutionInstanceName: true,
    },
  })
  if (!tenant) {
    throw new ChatbotHttpError(401, 'Empresa no autorizada para el chatbot')
  }

  return { integration, tenant }
}

export function publicIntegration(integration: {
  id: string
  tenantId: string
  evolutionInstanceName: string
  enabled: boolean
  textEnabled: boolean
  audioEnabled: boolean
  imageEnabled: boolean
  activationVersion: number
  apiKeyLast4: string | null
  apiKeyRotatedAt: Date | null
  activatedAt: Date | null
  activatedBy: string | null
  createdAt: Date
  updatedAt: Date
}) {
  return {
    id: integration.id,
    tenantId: integration.tenantId,
    evolutionInstanceName: integration.evolutionInstanceName,
    enabled: integration.enabled,
    textEnabled: integration.textEnabled,
    audioEnabled: integration.audioEnabled,
    imageEnabled: integration.imageEnabled,
    activationVersion: integration.activationVersion,
    apiKeyLast4: integration.apiKeyLast4,
    apiKeyRotatedAt: integration.apiKeyRotatedAt,
    activatedAt: integration.activatedAt,
    activatedBy: integration.activatedBy,
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  }
}
