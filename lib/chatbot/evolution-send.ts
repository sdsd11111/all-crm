import { prisma } from '@/lib/prisma'
import { parseZernioRemoteJid, sendTextViaZernio } from './zernio'

export type EvolutionSendResult = {
  ok: boolean
  messageId?: string
  error?: string
  uncertain?: boolean
}

export async function sendTextViaEvolution(input: {
  tenantId: string
  instanceName: string
  phone: string
  text: string
  remoteJid?: string
}): Promise<EvolutionSendResult> {
  const zernioTarget = parseZernioRemoteJid(input.remoteJid)
  if (zernioTarget) {
    return sendTextViaZernio({
      conversationId: zernioTarget.conversationId,
      text: input.text,
    })
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: input.tenantId },
    select: { evolutionApiUrl: true, evolutionApiKey: true },
  })
  const baseUrl = (tenant?.evolutionApiUrl || process.env.EVOLUTION_API_URL || '').trim().replace(/\/$/, '')
  const apiKey = (tenant?.evolutionApiKey || process.env.EVOLUTION_API_KEY || '').trim()
  if (!baseUrl || !apiKey) {
    return { ok: false, error: 'Integración de Evolution no configurada para la empresa' }
  }

  try {
    const response = await fetch(`${baseUrl}/message/sendText/${encodeURIComponent(input.instanceName)}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: input.phone, text: input.text }),
    })
    const data = (await response.json().catch(() => null)) as { key?: { id?: unknown }; id?: unknown } | null
    if (!response.ok) {
      return { ok: false, error: `Evolution respondió ${response.status}` }
    }
    const messageId =
      typeof data?.key?.id === 'string' ? data.key.id : typeof data?.id === 'string' ? data.id : undefined
    return { ok: true, messageId }
  } catch (error) {
    // No se sabe si Evolution alcanzó a enviar: queda incierto, no se reintenta a ciegas.
    return { ok: false, error: (error as Error).message, uncertain: true }
  }
}
