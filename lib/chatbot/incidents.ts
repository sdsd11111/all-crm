import { Prisma as ChatbotPrisma } from '@/lib/generated/chatbot-client'
import { getChatbotDb } from './db'

export type ChatbotIncidentKind =
  | 'HANDOFF_HUMAN'
  | 'HANDOFF_PRIVACY'
  | 'GUARDRAIL'
  | 'AI_ERROR'
  | 'TOOL_ERROR'
  | 'AUDIO_ERROR'

export type ChatbotIncidentInput = {
  tenantId: string
  instanceName: string
  conversationKey: string
  remoteJid: string
  kind: ChatbotIncidentKind
  /** Codigo corto para filtrar/agrupar (ej. invented_price, ai_tool, provider_http). */
  reason: string
  /** Explicacion legible para el administrador. */
  summary?: string | null
  userMessage?: string | null
  /** Respuesta original del modelo antes de guardrails, si existe. */
  aiRawReply?: string | null
  details?: Record<string, unknown> | null
}

function clamp(value: string | null | undefined, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed
}

function jsonSafe(
  value: Record<string, unknown> | null | undefined
): ChatbotPrisma.InputJsonValue | undefined {
  if (!value) return undefined
  try {
    return JSON.parse(JSON.stringify(value)) as ChatbotPrisma.InputJsonValue
  } catch {
    return undefined
  }
}

/**
 * Guarda una incidencia del bot (derivacion, bloqueo de guardrail, fallo de IA/audio)
 * y la replica en consola para diagnostico. Nunca lanza: si el registro falla,
 * el bot debe seguir respondiendo normalmente.
 */
export async function logChatbotIncident(
  input: ChatbotIncidentInput,
  db: ReturnType<typeof getChatbotDb> = getChatbotDb(),
  now: Date = new Date()
): Promise<void> {
  const reason = clamp(input.reason, 100) ?? 'sin_motivo'
  const summary = clamp(input.summary, 1000)
  const userMessage = clamp(input.userMessage, 2000)
  const aiRawReply = clamp(input.aiRawReply, 4000)
  const details = jsonSafe(input.details)
  try {
    await db.chatbotIncidentLog.create({
      data: {
        tenantId: input.tenantId,
        instanceName: input.instanceName,
        conversationKey: input.conversationKey,
        remoteJid: input.remoteJid,
        kind: input.kind,
        reason,
        summary,
        userMessage,
        aiRawReply,
        ...(details ? { details } : {}),
        createdAt: now,
      },
    })
  } catch (error) {
    console.error(
      `[chatbot-incident] no se pudo guardar ${input.kind}/${reason}:`,
      (error as Error).message
    )
  }
  console.warn(
    `[chatbot-incident] ${input.kind} · ${reason} · tenant=${input.tenantId} · conv=${input.conversationKey.slice(0, 12)}${summary ? ` · ${summary}` : ''}`
  )
}
