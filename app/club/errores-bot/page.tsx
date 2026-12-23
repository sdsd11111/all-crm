'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { RefreshCw, Terminal } from 'lucide-react'

interface IncidentLog {
  id: string
  instanceName: string
  remoteJid: string
  kind: string
  reason: string
  summary: string | null
  userMessage: string | null
  aiRawReply: string | null
  details: Record<string, unknown> | null
  createdAt: string
}

const KIND_LABELS: Record<string, string> = {
  HANDOFF_HUMAN: 'Derivó a humano',
  HANDOFF_PRIVACY: 'Derivó a privacidad',
  GUARDRAIL: 'Bloqueo de guardrail',
  AI_ERROR: 'Fallo de IA',
  TOOL_ERROR: 'Fallo de herramienta',
  AUDIO_ERROR: 'Fallo de audio',
}

const KIND_FILTERS = [
  { value: '', label: 'Todos' },
  { value: 'HANDOFF_HUMAN', label: 'Derivaciones a humano' },
  { value: 'HANDOFF_PRIVACY', label: 'Privacidad' },
  { value: 'GUARDRAIL', label: 'Guardrails' },
  { value: 'AI_ERROR', label: 'Fallos de IA' },
  { value: 'AUDIO_ERROR', label: 'Fallos de audio' },
]

function kindClass(kind: string): string {
  if (kind === 'GUARDRAIL' || kind === 'AI_ERROR' || kind === 'AUDIO_ERROR') {
    return 'border-red-400/30 bg-red-400/10 text-red-300'
  }
  if (kind === 'HANDOFF_PRIVACY') {
    return 'border-violet-400/30 bg-violet-400/10 text-violet-300'
  }
  return 'border-amber-400/30 bg-amber-400/10 text-amber-300'
}

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-EC', { timeZone: 'America/Guayaquil', hour12: false })
}

function phoneFromJid(remoteJid: string): string {
  const digits = remoteJid.replace(/@.*$/, '').replace(/[^0-9]/g, '')
  return digits || remoteJid
}

export default function ClubErroresBotPage() {
  const [incidents, setIncidents] = useState<IncidentLog[]>([])
  const [kind, setKind] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  async function load(selectedKind = kind) {
    setLoading(true)
    setError(null)
    try {
      const res = await axios.get('/api/club/chatbot-incidents', {
        params: { limit: 150, ...(selectedKind ? { kind: selectedKind } : {}) },
      })
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudieron cargar los logs')
      setIncidents(res.data.incidents || [])
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || 'No se pudieron cargar los logs')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(kind)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-white flex items-center gap-2">
            <Terminal className="w-7 h-7 text-[var(--color-primary,#00F5D4)]" />
            Errores del bot
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Registro de derivaciones a humano o privacidad, bloqueos de guardrails y fallos de IA o audio,
            con el mensaje del cliente y la respuesta original del bot para revisar y corregir.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load(kind)}
          className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-bold flex items-center gap-2 disabled:opacity-50 self-start"
        >
          <RefreshCw className="w-4 h-4" /> Recargar
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {KIND_FILTERS.map((item) => (
          <button
            key={item.value || 'all'}
            type="button"
            onClick={() => setKind(item.value)}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors ${
              kind === item.value
                ? 'bg-[var(--color-primary,#00F5D4)] text-black'
                : 'bg-white/5 text-zinc-300 hover:bg-white/10'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm font-bold text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-8 text-sm text-zinc-400">
          Cargando logs del bot…
        </div>
      ) : incidents.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-8 text-sm text-zinc-400">
          No hay incidencias registradas{kind ? ' con este filtro' : ''}.
        </div>
      ) : (
        <div className="space-y-3">
          {incidents.map((item) => (
            <article
              key={item.id}
              className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center gap-2 justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-black uppercase tracking-wide ${kindClass(item.kind)}`}>
                    {KIND_LABELS[item.kind] || item.kind}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-white/5 text-[11px] font-mono text-zinc-400">
                    {item.reason}
                  </span>
                </div>
                <span className="text-[11px] text-zinc-500">{formatDate(item.createdAt)}</span>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
                <span>Número: <strong className="text-zinc-200">+{phoneFromJid(item.remoteJid)}</strong></span>
                <span>Instancia: <strong className="text-zinc-200">{item.instanceName}</strong></span>
              </div>

              {item.summary && <p className="text-sm text-zinc-200">{item.summary}</p>}

              {item.userMessage && (
                <div className="rounded-xl bg-black/30 border border-white/5 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">
                    Mensaje del cliente
                  </div>
                  <p className="text-sm text-zinc-200 whitespace-pre-wrap break-words">{item.userMessage}</p>
                </div>
              )}

              {item.aiRawReply && (
                <div className="rounded-xl bg-red-950/20 border border-red-400/20 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-widest text-red-300/80 mb-1">
                    Respuesta original de la IA (antes de guardrails)
                  </div>
                  <p className="text-sm text-zinc-200 whitespace-pre-wrap break-words">{item.aiRawReply}</p>
                </div>
              )}

              {item.details && Object.keys(item.details).length > 0 && (
                <details className="text-xs text-zinc-400">
                  <summary className="cursor-pointer select-none hover:text-zinc-200">Ver detalle técnico</summary>
                  <pre className="mt-2 overflow-x-auto rounded-xl bg-black/40 p-3 text-[11px] text-zinc-300">
                    {JSON.stringify(item.details, null, 2)}
                  </pre>
                </details>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
