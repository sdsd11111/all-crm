'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Bell, RefreshCw, Save } from 'lucide-react'

type BranchNotifyRow = {
  id: string
  name: string
  code: string
  isMain: boolean
  notifyPhones: string[]
}

function parsePhones(value: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of value.split(/[\n,;]+/)) {
    const digits = part.replace(/\D/g, '')
    if (!digits || seen.has(digits)) continue
    seen.add(digits)
    result.push(digits)
  }
  return result
}

export default function ClubNotificacionesPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [version, setVersion] = useState(0)
  const [numbersText, setNumbersText] = useState('')
  const [branches, setBranches] = useState<BranchNotifyRow[]>([])
  const [branchTexts, setBranchTexts] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  function applyResponse(data: any, fallbackVersion: number) {
    setVersion(Number(data.version) || fallbackVersion)
    setNumbersText((data.humanNotifyPhones || []).join('\n'))
    const rows: BranchNotifyRow[] = Array.isArray(data.branches) ? data.branches : []
    setBranches(rows)
    const texts: Record<string, string> = {}
    for (const row of rows) texts[row.id] = (row.notifyPhones || []).join('\n')
    setBranchTexts(texts)
  }

  async function load() {
    setLoading(true)
    setMessage(null)
    try {
      const res = await axios.get('/api/club/chatbot-notifications')
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo cargar la configuración')
      applyResponse(res.data, 0)
    } catch (error: any) {
      setMessage({
        type: 'error',
        text: error?.response?.data?.error || error?.message || 'No se pudo cargar la configuración',
      })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      const phones = parsePhones(numbersText)
      const branchNotifyPhones: Record<string, string[]> = {}
      for (const branch of branches) {
        branchNotifyPhones[branch.id] = parsePhones(branchTexts[branch.id] || '')
      }
      const res = await axios.put('/api/club/chatbot-notifications', {
        version,
        humanNotifyPhones: phones,
        branchNotifyPhones,
      })
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo guardar')
      applyResponse(res.data, version + 1)
      setMessage({
        type: 'success',
        text: 'Números de aviso guardados. Cada sede notificará solo a sus números configurados.',
      })
    } catch (error: any) {
      setMessage({
        type: 'error',
        text: error?.response?.data?.error || error?.message || 'No se pudo guardar',
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="p-6 md:p-8 max-w-3xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-white flex items-center gap-2">
            <Bell className="w-7 h-7 text-[var(--color-primary,#00F5D4)]" />
            Avisos a humanos
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Configura a qué números de WhatsApp llega el aviso cuando el bot deriva una conversación a recepción, según la sede del cliente.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading || saving}
            onClick={() => void load()}
            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-bold flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className="w-4 h-4" /> Recargar
          </button>
          <button
            type="button"
            disabled={loading || saving}
            onClick={() => void save()}
            className="px-4 py-2.5 rounded-xl bg-[var(--color-primary,#00F5D4)] text-black text-xs font-black flex items-center gap-2 disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> {saving ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>

      {message && (
        <div
          role={message.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-4 py-3 text-sm font-bold ${
            message.type === 'error'
              ? 'border-red-400/30 bg-red-400/10 text-red-300'
              : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-300">
          Números por sede
        </h2>
        <p className="text-xs text-zinc-500">
          Si un cliente consulta o elige una sede y se deriva, el aviso llega solo a los números de esa sede. Si nunca eligió sede, se usa la sede matriz (Centro). Si una sede queda vacía, se usan los números por defecto de abajo.
        </p>
      </div>

      {branches.map((branch) => (
        <div
          key={branch.id}
          className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-3"
        >
          <label
            htmlFor={`notify-branch-${branch.id}`}
            className="block text-xs font-bold uppercase tracking-widest text-zinc-300"
          >
            Sede {branch.name}
            {branch.isMain ? ' (Matriz)' : ''}
            {branch.isMain ? (
              <span className="ml-2 normal-case tracking-normal font-normal text-zinc-500">
                · sede por defecto si no eligen sede
              </span>
            ) : null}
          </label>
          <textarea
            id={`notify-branch-${branch.id}`}
            value={branchTexts[branch.id] || ''}
            onChange={(event) =>
              setBranchTexts((current) => ({ ...current, [branch.id]: event.target.value }))
            }
            rows={2}
            disabled={loading || saving}
            placeholder={'Ej.\n593967491847'}
            className="w-full bg-zinc-900 border border-white/10 rounded-xl px-4 py-3 text-sm text-white font-mono focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
          />
          <p className="text-xs text-zinc-500">
            Números que reciben los avisos de esta sede (uno por línea o separados por coma).
          </p>
        </div>
      ))}

      <div className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-3">
        <label htmlFor="human-notify-phones" className="block text-xs font-bold uppercase tracking-widest text-zinc-400">
          Números por defecto (si una sede no tiene números propios)
        </label>
        <textarea
          id="human-notify-phones"
          value={numbersText}
          onChange={(event) => setNumbersText(event.target.value)}
          rows={4}
          disabled={loading || saving}
          placeholder={'Ej.\n593963410409'}
          className="w-full bg-zinc-900 border border-white/10 rounded-xl px-4 py-3 text-sm text-white font-mono focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
        />
        <p className="text-xs text-zinc-500">
          Usa número completo con código de país, solo dígitos (ej. 593963410409). El aviso se envía por Evolution (instancia del gimnasio).
        </p>
      </div>
    </div>
  )
}
