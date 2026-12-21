'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Bell, RefreshCw, Save } from 'lucide-react'

export default function ClubNotificacionesPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [version, setVersion] = useState(0)
  const [numbersText, setNumbersText] = useState('')
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  async function load() {
    setLoading(true)
    setMessage(null)
    try {
      const res = await axios.get('/api/club/chatbot-notifications')
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo cargar la configuración')
      setVersion(Number(res.data.version) || 0)
      setNumbersText((res.data.humanNotifyPhones || []).join('\n'))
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
      const phones = numbersText
        .split(/[\n,;]+/)
        .map((value) => value.replace(/\D/g, ''))
        .filter(Boolean)
      const res = await axios.put('/api/club/chatbot-notifications', {
        version,
        humanNotifyPhones: phones,
      })
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo guardar')
      setVersion(Number(res.data.version) || version + 1)
      setNumbersText((res.data.humanNotifyPhones || []).join('\n'))
      setMessage({
        type: 'success',
        text: 'Números de aviso guardados. Se notificará a estos números cuando una conversación pase a humano o privacidad.',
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
            Números de WhatsApp internos que recibirán un aviso cuando el bot derive una conversación a atención humana o privacidad.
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

      <div className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-3">
        <label htmlFor="human-notify-phones" className="block text-xs font-bold uppercase tracking-widest text-zinc-400">
          Números de aviso (uno por línea o separados por coma)
        </label>
        <textarea
          id="human-notify-phones"
          value={numbersText}
          onChange={(event) => setNumbersText(event.target.value)}
          rows={5}
          disabled={loading || saving}
          placeholder={'Ej.\n593963410409'}
          className="w-full bg-zinc-900 border border-white/10 rounded-xl px-4 py-3 text-sm text-white font-mono focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
        />
        <p className="text-xs text-zinc-500">
          Usa número completo con código de país, solo dígitos (ej. 593963410409). El aviso se envía desde la instancia de WhatsApp del gimnasio a estos números.
        </p>
      </div>
    </div>
  )
}
