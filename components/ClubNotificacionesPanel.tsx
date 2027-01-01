'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Bell, Plus, RefreshCw, Save, Trash2 } from 'lucide-react'

type StaffRow = {
  id: string
  name: string
  phone: string
  days: number[]
  start: string
  end: string
  active: boolean
}

type BranchNotifyRow = {
  id: string
  name: string
  code: string
  isMain: boolean
  notifyPhones: string[]
  notifyStaff: StaffRow[]
}

type NoticeRow = {
  id: string
  branchName: string
  staffName: string | null
  staffPhone: string
  customerName: string | null
  customerPhone: string
  mode: string
  status: string
  error: string | null
  sentAt: string
  answeredAt: string | null
  responseSeconds: number | null
}

const DAY_LABELS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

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

function newStaffRow(): StaffRow {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `staff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return { id, name: '', phone: '', days: [0, 1, 2, 3, 4, 5], start: '08:00', end: '20:00', active: true }
}

function formatDateTime(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-EC', {
    timeZone: 'America/Guayaquil',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatSeconds(value: number | null): string {
  if (value === null || value === undefined) return '—'
  if (value < 60) return `${value}s`
  const minutes = Math.floor(value / 60)
  const seconds = value % 60
  return `${minutes}m ${seconds}s`
}

export default function ClubNotificacionesPanel({
  embedded = false,
  onSaved,
}: {
  embedded?: boolean
  onSaved?: () => void
}) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [version, setVersion] = useState(0)
  const [numbersText, setNumbersText] = useState('')
  const [branches, setBranches] = useState<BranchNotifyRow[]>([])
  const [branchTexts, setBranchTexts] = useState<Record<string, string>>({})
  const [notices, setNotices] = useState<NoticeRow[]>([])
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  function applyResponse(data: any, fallbackVersion: number) {
    setVersion(Number(data.version) || fallbackVersion)
    setNumbersText((data.humanNotifyPhones || []).join('\n'))
    const rows: BranchNotifyRow[] = Array.isArray(data.branches)
      ? data.branches.map((row: any) => ({
          id: row.id,
          name: row.name,
          code: row.code || '',
          isMain: Boolean(row.isMain),
          notifyPhones: Array.isArray(row.notifyPhones) ? row.notifyPhones : [],
          notifyStaff: Array.isArray(row.notifyStaff) ? row.notifyStaff : [],
        }))
      : []
    setBranches(rows)
    const texts: Record<string, string> = {}
    for (const row of rows) texts[row.id] = (row.notifyPhones || []).join('\n')
    setBranchTexts(texts)
    if (Array.isArray(data.notices)) setNotices(data.notices)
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

  function updateStaff(branchId: string, staffId: string, patch: Partial<StaffRow>) {
    setBranches((current) =>
      current.map((branch) =>
        branch.id === branchId
          ? {
              ...branch,
              notifyStaff: branch.notifyStaff.map((staff) =>
                staff.id === staffId ? { ...staff, ...patch } : staff
              ),
            }
          : branch
      )
    )
  }

  function toggleStaffDay(branchId: string, staffId: string, day: number) {
    setBranches((current) =>
      current.map((branch) => {
        if (branch.id !== branchId) return branch
        return {
          ...branch,
          notifyStaff: branch.notifyStaff.map((staff) => {
            if (staff.id !== staffId) return staff
            const days = staff.days.includes(day)
              ? staff.days.filter((item) => item !== day)
              : [...staff.days, day].sort((a, b) => a - b)
            return { ...staff, days }
          }),
        }
      })
    )
  }

  function addStaff(branchId: string) {
    setBranches((current) =>
      current.map((branch) =>
        branch.id === branchId
          ? { ...branch, notifyStaff: [...branch.notifyStaff, newStaffRow()] }
          : branch
      )
    )
  }

  function removeStaff(branchId: string, staffId: string) {
    setBranches((current) =>
      current.map((branch) =>
        branch.id === branchId
          ? { ...branch, notifyStaff: branch.notifyStaff.filter((staff) => staff.id !== staffId) }
          : branch
      )
    )
  }

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      const phones = parsePhones(numbersText)
      const branchNotifyPhones: Record<string, string[]> = {}
      const branchNotifyStaff: Record<string, StaffRow[]> = {}
      for (const branch of branches) {
        branchNotifyPhones[branch.id] = parsePhones(branchTexts[branch.id] || '')
        branchNotifyStaff[branch.id] = branch.notifyStaff
          .filter((staff) => staff.name.trim() || staff.phone.trim())
          .map((staff) => ({ ...staff, name: staff.name.trim(), phone: staff.phone.replace(/\D/g, '') }))
      }
      const res = await axios.put('/api/club/chatbot-notifications', {
        version,
        humanNotifyPhones: phones,
        branchNotifyPhones,
        branchNotifyStaff,
      })
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo guardar')
      applyResponse(res.data, version + 1)
      setMessage({
        type: 'success',
        text: 'Guardado. El aviso se enviará a la persona de recepción que esté de turno en la sede; si nadie está de turno, a los números de aviso de la sede.',
      })
      onSaved?.()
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
    <div className={embedded ? 'space-y-4' : 'p-6 md:p-8 max-w-4xl mx-auto space-y-6'}>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          {!embedded && (
            <h1 className="text-3xl font-black tracking-tight text-white flex items-center gap-2">
              <Bell className="w-7 h-7 text-[var(--color-primary,#00F5D4)]" />
              Avisos a humanos
            </h1>
          )}
          <p className="text-sm text-zinc-400 mt-1">
            Configura las personas de recepción por sede y su horario de turno. El aviso de derivación llega a quien esté de turno en la sede del cliente.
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

      {branches.map((branch) => (
        <div
          key={branch.id}
          className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-4"
        >
          <div>
            <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-300">
              Sede {branch.name}
              {branch.isMain ? ' (Matriz)' : ''}
            </h2>
            <p className="text-xs text-zinc-500 mt-1">
              Personas de recepción con su horario (hora de Ecuador). Si el cliente no elige sede, se usa la sede matriz.
            </p>
          </div>

          <div className="space-y-3">
            {branch.notifyStaff.length === 0 && (
              <p className="text-xs text-zinc-500">Aún no hay recepcionistas registrados en esta sede.</p>
            )}
            {branch.notifyStaff.map((staff) => (
              <div
                key={staff.id}
                className="rounded-xl border border-white/10 bg-zinc-900/60 p-3 space-y-2"
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                  <input
                    value={staff.name}
                    onChange={(event) => updateStaff(branch.id, staff.id, { name: event.target.value })}
                    disabled={loading || saving}
                    placeholder="Nombre (ej. Juan)"
                    className="md:col-span-4 bg-zinc-900 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
                  />
                  <input
                    value={staff.phone}
                    onChange={(event) =>
                      updateStaff(branch.id, staff.id, { phone: event.target.value.replace(/\D/g, '') })
                    }
                    disabled={loading || saving}
                    placeholder="WhatsApp (ej. 593967491847)"
                    className="md:col-span-4 bg-zinc-900 border border-white/10 rounded-lg px-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
                  />
                  <div className="md:col-span-3 flex items-center gap-2">
                    <input
                      type="time"
                      value={staff.start}
                      onChange={(event) => updateStaff(branch.id, staff.id, { start: event.target.value })}
                      disabled={loading || saving}
                      className="w-full bg-zinc-900 border border-white/10 rounded-lg px-2 py-2 text-xs text-white"
                    />
                    <span className="text-zinc-500 text-xs">a</span>
                    <input
                      type="time"
                      value={staff.end}
                      onChange={(event) => updateStaff(branch.id, staff.id, { end: event.target.value })}
                      disabled={loading || saving}
                      className="w-full bg-zinc-900 border border-white/10 rounded-lg px-2 py-2 text-xs text-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => removeStaff(branch.id, staff.id)}
                    disabled={loading || saving}
                    title="Quitar persona"
                    className="md:col-span-1 justify-self-end p-2 rounded-lg bg-white/5 hover:bg-red-500/20 text-zinc-300 hover:text-red-300 disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    {DAY_LABELS.map((label, day) => {
                      const selected = staff.days.includes(day)
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() => toggleStaffDay(branch.id, staff.id, day)}
                          disabled={loading || saving}
                          className={`w-7 h-7 rounded-lg text-[11px] font-bold border ${
                            selected
                              ? 'bg-[var(--color-primary,#00F5D4)] text-black border-transparent'
                              : 'bg-white/5 text-zinc-400 border-white/10'
                          }`}
                        >
                          {label}
                        </button>
                      )
                    })}
                  </div>
                  <label className="ml-2 flex items-center gap-1.5 text-xs text-zinc-400">
                    <input
                      type="checkbox"
                      checked={staff.active}
                      onChange={(event) =>
                        updateStaff(branch.id, staff.id, { active: event.target.checked })
                      }
                      disabled={loading || saving}
                    />
                    Activo
                  </label>
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={() => addStaff(branch.id)}
              disabled={loading || saving}
              className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> Agregar recepcionista
            </button>
          </div>

          <div className="space-y-2 pt-2 border-t border-white/10">
            <label
              htmlFor={`notify-branch-${branch.id}`}
              className="block text-[11px] font-bold uppercase tracking-widest text-zinc-500"
            >
              Números de aviso de la sede (si nadie está de turno)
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
              className="w-full bg-zinc-900 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
            />
          </div>
        </div>
      ))}

      <div className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-3">
        <label htmlFor="human-notify-phones" className="block text-xs font-bold uppercase tracking-widest text-zinc-400">
          Números por defecto (si la sede no tiene personas ni números propios)
        </label>
        <textarea
          id="human-notify-phones"
          value={numbersText}
          onChange={(event) => setNumbersText(event.target.value)}
          rows={3}
          disabled={loading || saving}
          placeholder={'Ej.\n593963410409'}
          className="w-full bg-zinc-900 border border-white/10 rounded-xl px-4 py-3 text-sm text-white font-mono focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
        />
        <p className="text-xs text-zinc-500">
          Usa número completo con código de país, solo dígitos. El aviso se envía por Evolution (instancia del gimnasio).
        </p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-300">
            Historial de avisos
          </h2>
          <span className="text-[11px] text-zinc-500">Últimos 50</span>
        </div>
        {notices.length === 0 ? (
          <p className="text-xs text-zinc-500">Todavía no hay avisos enviados.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-zinc-500 uppercase text-[10px] tracking-widest">
                <tr>
                  <th className="py-2 pr-3">Cliente</th>
                  <th className="py-2 pr-3">Sede</th>
                  <th className="py-2 pr-3">Avisado</th>
                  <th className="py-2 pr-3">Envío</th>
                  <th className="py-2 pr-3">Respondió</th>
                  <th className="py-2">Tiempo</th>
                </tr>
              </thead>
              <tbody className="text-zinc-300">
                {notices.map((notice) => (
                  <tr key={notice.id} className="border-t border-white/5">
                    <td className="py-2 pr-3">
                      <div className="font-semibold text-white">{notice.customerName || 'Cliente'}</div>
                      <div className="text-[11px] text-zinc-500">+{notice.customerPhone}</div>
                    </td>
                    <td className="py-2 pr-3">{notice.branchName}</td>
                    <td className="py-2 pr-3">
                      <div>{notice.staffName || 'Sin nombre'}</div>
                      <div className="text-[11px] text-zinc-500">+{notice.staffPhone}</div>
                    </td>
                    <td className="py-2 pr-3">
                      <div
                        className={
                          notice.status === 'SENT'
                            ? 'text-emerald-400'
                            : notice.status === 'FAILED'
                              ? 'text-red-400'
                              : 'text-amber-400'
                        }
                      >
                        {notice.status === 'SENT' ? 'Enviado' : notice.status === 'FAILED' ? 'Falló' : notice.status}
                      </div>
                      <div className="text-[11px] text-zinc-500">{formatDateTime(notice.sentAt)}</div>
                    </td>
                    <td className="py-2 pr-3">
                      {notice.answeredAt ? formatDateTime(notice.answeredAt) : '—'}
                    </td>
                    <td className="py-2">{formatSeconds(notice.responseSeconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
