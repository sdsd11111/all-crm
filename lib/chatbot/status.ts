export type TenantChatbotSummary = {
  evolutionInstanceName: string
  enabled: boolean
  textEnabled: boolean
  audioEnabled: boolean
  imageEnabled: boolean
  activationVersion: number
  apiKeyLast4: string | null
  activatedAt: string | null
}

export type ChatbotTenantStatusKey = 'unconfigured' | 'disabled' | 'enabled' | 'review'

export type ChatbotTenantStatus = {
  key: ChatbotTenantStatusKey
  label: string
  detail: string
}

export function getChatbotTenantStatus(
  tenantInstanceName: string | null | undefined,
  chatbot: TenantChatbotSummary | null | undefined
): ChatbotTenantStatus {
  if (!chatbot) {
    return { key: 'unconfigured', label: 'Sin configurar', detail: 'No tiene chatbot habilitado' }
  }
  if (!chatbot.enabled) {
    return { key: 'disabled', label: 'Desactivado', detail: 'Integración creada pero apagada' }
  }
  if (!tenantInstanceName || chatbot.evolutionInstanceName !== tenantInstanceName) {
    return { key: 'review', label: 'Revisar instancia', detail: 'La instancia autorizada no coincide con la de la empresa' }
  }
  return {
    key: 'enabled',
    label: 'Activado',
    detail: `Canal texto ${chatbot.textEnabled ? 'habilitado' : 'apagado'}`,
  }
}

export const CHATBOT_FILTERS = [
  { id: 'all', label: 'Todos' },
  { id: 'enabled', label: 'Activados' },
  { id: 'disabled', label: 'Desactivados' },
  { id: 'without', label: 'Sin chatbot' },
  { id: 'with', label: 'Con chatbot' },
] as const

export type ChatbotFilterId = (typeof CHATBOT_FILTERS)[number]['id']

export function matchesChatbotFilter(
  tenantInstanceName: string | null | undefined,
  chatbot: TenantChatbotSummary | null | undefined,
  filter: ChatbotFilterId
): boolean {
  if (filter === 'all') return true
  if (filter === 'with') return !!chatbot
  if (filter === 'without') return !chatbot
  if (filter === 'enabled') return !!chatbot?.enabled
  return !!chatbot && !chatbot.enabled
}
