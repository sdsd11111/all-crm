"use client"

import { useEffect, useState } from 'react'
import { Bot, Check, Copy, KeyRound, Power, RefreshCw } from 'lucide-react'

interface Integration {
  id: string
  tenantId: string
  evolutionInstanceName: string
  enabled: boolean
  textEnabled: boolean
  audioEnabled: boolean
  imageEnabled: boolean
  activationVersion: number
  apiKeyLast4: string | null
  apiKeyRotatedAt: string | null
  activatedAt: string | null
  activatedBy: string | null
}

interface TenantInfo {
  id: string
  name: string
  slug: string
  isActive: boolean
  evolutionInstanceName: string | null
}

export function ChatbotActivation({ tenantId }: { tenantId: string }) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [tenant, setTenant] = useState<TenantInfo | null>(null)
  const [integration, setIntegration] = useState<Integration | null>(null)
  const [instanceName, setInstanceName] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [textEnabled, setTextEnabled] = useState(false)
  const [audioEnabled, setAudioEnabled] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [copied, setCopied] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const res = await fetch(`/api/superadmin/tenants/${tenantId}/chatbot`, { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo cargar el módulo')
      setTenant(data.tenant)
      const current: Integration | null = data.integrations?.[0] ?? null
      setIntegration(current)
      setInstanceName(current?.evolutionInstanceName || data.tenant.evolutionInstanceName || '')
      setEnabled(Boolean(current?.enabled))
      setTextEnabled(Boolean(current?.textEnabled))
      setAudioEnabled(Boolean(current?.audioEnabled))
      setMessage(null)
    } catch (error) {
      setMessage({ type: 'error', text: (error as Error).message })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId])

  async function save() {
    if (enabled && !integration?.enabled) {
      const ok = window.confirm(
        `¿Activar el chatbot de texto para "${tenant?.name}" usando la instancia ${instanceName}? Esta acción queda registrada en auditoría.`
      )
      if (!ok) return
    }
    if (!enabled && integration?.enabled) {
      const ok = window.confirm('¿Desactivar el chatbot? Se cancelarán los trabajos pendientes y no se reenviarán al reactivar.')
      if (!ok) return
    }

    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/superadmin/tenants/${tenantId}/chatbot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          evolutionInstanceName: instanceName.trim(),
          enabled,
          textEnabled,
          audioEnabled: enabled && textEnabled && audioEnabled,
          imageEnabled: false,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo guardar')
      setIntegration(data.integration)
      setEnabled(data.integration.enabled)
      setTextEnabled(data.integration.textEnabled)
      setAudioEnabled(Boolean(data.integration.audioEnabled))
      setMessage({
        type: 'success',
        text: data.integration.enabled ? 'Chatbot activado. Queda auditado.' : 'Configuración guardada. El chatbot está desactivado.',
      })
    } catch (error) {
      setMessage({ type: 'error', text: (error as Error).message })
    } finally {
      setSaving(false)
    }
  }

  async function rotateKey() {
    const ok = window.confirm(
      '¿Generar/rotar la credencial? La credencial anterior dejará de funcionar inmediatamente para la landing.'
    )
    if (!ok) return
    setSaving(true)
    setMessage(null)
    setApiKey('')
    try {
      const res = await fetch(`/api/superadmin/tenants/${tenantId}/chatbot`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rotate-key' }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo generar la credencial')
      setIntegration(data.integration)
      setApiKey(data.apiKey)
      setMessage({ type: 'success', text: 'Credencial generada. Cópiala ahora: no se mostrará completa de nuevo.' })
    } catch (error) {
      setMessage({ type: 'error', text: (error as Error).message })
    } finally {
      setSaving(false)
    }
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(apiKey)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setMessage({ type: 'error', text: 'No se pudo copiar. Selecciona el texto manualmente.' })
    }
  }

  return (
    <div className="bg-[var(--bg-card,#05101C)] border border-[var(--border-card,rgba(0,245,212,0.15))] p-6 rounded-2xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2 font-display">
          <Bot className="w-4 h-4 text-[#00F5D4]" />
          <span>6. Chatbot IA · Módulo SaaS</span>
        </h2>
        <span
          className={`text-[11px] font-bold uppercase px-3 py-1 rounded-full border ${
            integration?.enabled
              ? 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10'
              : 'text-zinc-400 border-white/10 bg-white/5'
          }`}
        >
          {integration?.enabled ? 'Activado' : 'Desactivado por defecto'}
        </span>
      </div>

      <p className="text-xs text-zinc-400">
        Solo SuperAdmin puede activar este módulo. El motor, la cola y la memoria viven en ALLCRM; la landing solo administra
        información complementaria y planes oficiales en solo lectura. El número real de WhatsApp no se reconecta ni se modifica aquí.
      </p>

      {loading ? (
        <p className="text-xs text-zinc-400">Cargando módulo de chatbot…</p>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-zinc-400">Instancia autorizada de Evolution</label>
              <input
                type="text"
                value={instanceName}
                onChange={(e) => setInstanceName(e.target.value)}
                placeholder="gym_bot"
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-2.5 text-white text-sm font-mono focus:outline-none focus:border-[#00F5D4]"
              />
              <p className="text-[11px] text-zinc-500">
                Debe coincidir con la instancia configurada para la empresa{tenant?.evolutionInstanceName ? ` (${tenant.evolutionInstanceName})` : ''}. No crea ni desconecta instancias.
              </p>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-bold text-zinc-400 block">Canales</span>
              <label className="flex items-center gap-2 text-sm text-white">
                <input
                  type="checkbox"
                  checked={textEnabled}
                  onChange={(e) => {
                    setTextEnabled(e.target.checked)
                    if (!e.target.checked) setAudioEnabled(false)
                  }}
                  className="accent-[#00F5D4] w-4 h-4"
                />
                Texto (piloto)
              </label>
              <label className="flex items-center gap-2 text-sm text-white">
                <input
                  type="checkbox"
                  checked={audioEnabled}
                  disabled={!enabled || !textEnabled}
                  onChange={(e) => setAudioEnabled(e.target.checked)}
                  className="accent-[#00F5D4] w-4 h-4 disabled:opacity-40"
                />
                Audio (notas de voz, transcripción con Gemini)
              </label>
              <div className="flex flex-wrap gap-4 text-xs text-zinc-500">
                <label className="flex items-center gap-2">
                  <input type="checkbox" disabled className="w-4 h-4" />
                  Imagen / video (deshabilitado por ahora)
                </label>
              </div>
              <label className="flex items-center gap-2 text-sm text-white pt-1">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => {
                    setEnabled(e.target.checked)
                    if (!e.target.checked) setAudioEnabled(false)
                  }}
                  className="accent-[#00F5D4] w-4 h-4"
                />
                Módulo activado para esta empresa
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={saving || !instanceName.trim() || (enabled && !textEnabled)}
              onClick={() => void save()}
              className="px-4 py-2.5 rounded-xl bg-[#00F5D4] hover:bg-[#00e5ff] text-black text-xs font-bold transition-all flex items-center gap-2 disabled:opacity-50"
            >
              <Power className="w-4 h-4" />
              {saving ? 'Guardando…' : enabled ? 'Guardar / activar' : 'Guardar desactivado'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void load()}
              className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-bold transition-all flex items-center gap-2 disabled:opacity-50"
            >
              <RefreshCw className="w-4 h-4" />
              Recargar
            </button>
            {integration && (
              <span className="text-[11px] text-zinc-500 font-mono">
                v{integration.activationVersion} · clave {integration.apiKeyLast4 ? `••••${integration.apiKeyLast4}` : 'sin generar'}
              </span>
            )}
          </div>

          <div className="pt-4 border-t border-white/5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold text-zinc-300 block">Credencial servidor a servidor para la landing</span>
                <p className="text-[11px] text-zinc-500">
                  Se guarda solo el hash en ALLCRM. Va en el entorno privado de la landing, nunca en variables VITE ni en el navegador.
                </p>
              </div>
              <button
                type="button"
                disabled={saving || !integration}
                onClick={() => void rotateKey()}
                className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-bold transition-all flex items-center gap-2 disabled:opacity-50"
              >
                <KeyRound className="w-4 h-4" />
                Generar / rotar credencial
              </button>
            </div>

            {apiKey && (
              <div className="rounded-xl border border-amber-400/30 bg-amber-400/5 p-3 space-y-2">
                <p className="text-[11px] text-amber-300 font-bold">
                  Copia esta credencial ahora. No se mostrará completa otra vez.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    readOnly
                    value={apiKey}
                    className="flex-1 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void copyKey()}
                    className="px-3 py-2 rounded-lg bg-[#00F5D4] text-black text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    {copied ? 'Copiada' : 'Copiar'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {message && (
        <p
          role={message.type === 'error' ? 'alert' : 'status'}
          className={`text-xs font-bold ${message.type === 'error' ? 'text-red-400' : 'text-emerald-300'}`}
        >
          {message.text}
        </p>
      )}
    </div>
  )
}
