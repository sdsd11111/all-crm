'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Bell, CalendarDays, Megaphone, Plus, RefreshCw, Save, ShieldCheck, Trash2 } from 'lucide-react'

const WEEK_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'] as const

type BranchPromotion = {
  title: string
  description: string
  startDate: string
  endDate: string
  active: boolean
}

type ScheduleException = {
  date: string
  closed: boolean
  hours: string
  note: string
}

type ClassSchedule = {
  name: string
  days: number[]
  hours: string
  note: string
}

type BranchSettings = {
  branchId: string
  hours: string[]
  exceptions: ScheduleException[]
  promotions: BranchPromotion[]
  classes: ClassSchedule[]
}

type BranchInfo = {
  id: string
  name: string
  code: string
  isMain: boolean
}

type AdminCorrection = {
  id: string
  text: string
  createdAt: string
}

type Tab = 'schedule' | 'promotions' | 'notifications' | 'admin'

const inputClass =
  'w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]'

function emptyBranchSettings(branchId: string): BranchSettings {
  return {
    branchId,
    hours: WEEK_DAYS.map(() => ''),
    exceptions: [],
    promotions: [],
    classes: [],
  }
}

function hoursRange(value: string) {
  const [start = '06:00', end = '21:00'] = value ? value.split('-') : []
  return { start, end }
}

function parseNotifyPhones(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[\n,;]+/)
        .map((value) => value.replace(/\D/g, ''))
        .filter((digits) => /^\d{7,15}$/.test(digits))
    )
  ).slice(0, 20)
}

function collectGymPromotions(branches: BranchSettings[]): BranchPromotion[] {
  const seen = new Set<string>()
  const result: BranchPromotion[] = []
  for (const branch of branches) {
    for (const promo of branch.promotions) {
      const key = JSON.stringify([promo.title, promo.description, promo.startDate, promo.endDate, promo.active])
      if (seen.has(key)) continue
      seen.add(key)
      result.push(promo)
    }
  }
  return result
}

export default function ClubConfiguracionBotPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [version, setVersion] = useState(0)
  const [branches, setBranches] = useState<BranchInfo[]>([])
  const [settingsBranches, setSettingsBranches] = useState<BranchSettings[]>([])
  const [branchId, setBranchId] = useState('')
  const [tab, setTab] = useState<Tab>('schedule')
  const [notifyText, setNotifyText] = useState('')
  const [adminPhonesText, setAdminPhonesText] = useState('')
  const [savedAdminPhones, setSavedAdminPhones] = useState<string[]>([])
  const [corrections, setCorrections] = useState<AdminCorrection[]>([])
  const [savingAdmin, setSavingAdmin] = useState(false)
  const [deletingCorrectionId, setDeletingCorrectionId] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState('')
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const parsedNotifyPhones = parseNotifyPhones(notifyText)
  const parsedAdminPhones = parseNotifyPhones(adminPhonesText)
  const adminDirty = JSON.stringify(parsedAdminPhones) !== JSON.stringify(savedAdminPhones)
  const dirty =
    !loading &&
    snapshot !== JSON.stringify({ branches: settingsBranches, humanNotifyPhones: parsedNotifyPhones })
  const selectedBranch = branches.find((branch) => branch.id === branchId) ?? null
  const branchSettings = settingsBranches.find((item) => item.branchId === branchId) ?? null
  const gymPromotions = settingsBranches[0]?.promotions ?? []

  async function load() {
    setLoading(true)
    setMessage(null)
    try {
      const res = await axios.get('/api/club/chatbot-promotions')
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo cargar la configuración')
      const nextBranches: BranchInfo[] = res.data.branches || []
      const rawBranches: BranchSettings[] = res.data.settings?.branches || []
      const baseSettings = nextBranches.map((branch) => {
        const found = rawBranches.find((item) => item.branchId === branch.id)
        return found
          ? {
              branchId: found.branchId,
              hours: WEEK_DAYS.map((_, index) => found.hours?.[index] || ''),
              exceptions: found.exceptions || [],
              promotions: found.promotions || [],
              classes: Array.isArray(found.classes) ? found.classes : [],
            }
          : emptyBranchSettings(branch.id)
      })
      const promotions = collectGymPromotions(baseSettings)
      const nextSettings = baseSettings.map((branch) => ({ ...branch, promotions }))
      const phones: string[] = res.data.settings?.humanNotifyPhones || []
      setVersion(Number(res.data.version) || 0)
      setBranches(nextBranches)
      setSettingsBranches(nextSettings)
      setBranchId((current) =>
        current && nextBranches.some((branch) => branch.id === current)
          ? current
          : (nextBranches[0]?.id ?? '')
      )
      setNotifyText(phones.join('\n'))
      setSnapshot(JSON.stringify({ branches: nextSettings, humanNotifyPhones: phones }))
      try {
        const adminRes = await axios.get('/api/club/chatbot-admin')
        if (adminRes.data?.success) {
          const adminPhones: string[] = adminRes.data.adminPhones || []
          setAdminPhonesText(adminPhones.join('\n'))
          setSavedAdminPhones(adminPhones)
          setCorrections(adminRes.data.corrections || [])
        }
      } catch {
        setAdminPhonesText('')
        setSavedAdminPhones([])
        setCorrections([])
      }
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

  function patchBranch(branchIdToPatch: string, change: Partial<BranchSettings>) {
    setSettingsBranches((prev) =>
      prev.map((branch) => (branch.branchId === branchIdToPatch ? { ...branch, ...change } : branch))
    )
    setMessage(null)
  }

  function toggleDay(index: number, open: boolean) {
    if (!branchSettings) return
    if (open) {
      const current = branchSettings.hours[index] || ''
      const { start, end } = current ? hoursRange(current) : { start: '06:00', end: '21:00' }
      patchBranch(branchId, {
        hours: branchSettings.hours.map((item, i) => (i === index ? `${start}-${end}` : item)),
      })
    } else {
      patchBranch(branchId, {
        hours: branchSettings.hours.map((item, i) => (i === index ? '' : item)),
      })
    }
  }

  function setDayTime(index: number, side: 'start' | 'end', value: string) {
    if (!branchSettings) return
    const { start, end } = hoursRange(branchSettings.hours[index] || '')
    const nextStart = side === 'start' ? value : start
    const nextEnd = side === 'end' ? value : end
    patchBranch(branchId, {
      hours: branchSettings.hours.map((item, i) => (i === index ? `${nextStart}-${nextEnd}` : item)),
    })
  }

  function addException() {
    if (!branchSettings) return
    patchBranch(branchId, {
      exceptions: [...branchSettings.exceptions, { date: '', closed: true, hours: '', note: '' }],
    })
  }

  function patchException(index: number, change: Partial<ScheduleException>) {
    if (!branchSettings) return
    patchBranch(branchId, {
      exceptions: branchSettings.exceptions.map((item, i) => (i === index ? { ...item, ...change } : item)),
    })
  }

  function removeException(index: number) {
    if (!branchSettings) return
    patchBranch(branchId, {
      exceptions: branchSettings.exceptions.filter((_, i) => i !== index),
    })
  }

  function patchGymPromotions(updater: (promotions: BranchPromotion[]) => BranchPromotion[]) {
    setSettingsBranches((prev) => {
      const currentPromotions = prev[0]?.promotions ?? []
      const nextPromotions = updater(currentPromotions)
      return prev.map((branch) => ({ ...branch, promotions: nextPromotions }))
    })
    setMessage(null)
  }

  function addPromotion() {
    patchGymPromotions((promotions) => [
      ...promotions,
      { title: '', description: '', startDate: '', endDate: '', active: true },
    ])
  }

  function patchPromotion(index: number, change: Partial<BranchPromotion>) {
    patchGymPromotions((promotions) =>
      promotions.map((item, i) => (i === index ? { ...item, ...change } : item))
    )
  }

  function removePromotion(index: number) {
    patchGymPromotions((promotions) => promotions.filter((_, i) => i !== index))
  }

  async function save() {
    if (!dirty || saving) return
    setSaving(true)
    setMessage(null)
    try {
      const res = await axios.put('/api/club/chatbot-promotions', {
        version,
        branches: settingsBranches,
        humanNotifyPhones: parsedNotifyPhones,
      })
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo guardar')
      const savedBranches: BranchSettings[] = res.data.settings?.branches || settingsBranches
      const savedPhones: string[] = res.data.settings?.humanNotifyPhones || parsedNotifyPhones
      setVersion(Number(res.data.version) || version + 1)
      setSettingsBranches(savedBranches)
      setNotifyText(savedPhones.join('\n'))
      setSnapshot(JSON.stringify({ branches: savedBranches, humanNotifyPhones: savedPhones }))
      setMessage({
        type: 'success',
        text: 'Configuración del bot guardada. Los horarios, excepciones, promociones y avisos ya están activos.',
      })
    } catch (error: any) {
      setMessage({
        type: 'error',
        text: error?.response?.data?.error || error?.message || 'No se pudo guardar la configuración',
      })
    } finally {
      setSaving(false)
    }
  }

  async function saveAdminPhones() {
    if (savingAdmin || !adminDirty) return
    setSavingAdmin(true)
    setMessage(null)
    try {
      const res = await axios.put('/api/club/chatbot-admin', { adminPhones: parsedAdminPhones })
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo guardar')
      const saved: string[] = res.data.adminPhones || parsedAdminPhones
      setSavedAdminPhones(saved)
      setAdminPhonesText(saved.join('\n'))
      setMessage({
        type: 'success',
        text: 'Número autorizado guardado. Desde ese WhatsApp el bot responde a /corregir, /correcciones, /borrar y /reset.',
      })
    } catch (error: any) {
      setMessage({
        type: 'error',
        text: error?.response?.data?.error || error?.message || 'No se pudo guardar el número autorizado',
      })
    } finally {
      setSavingAdmin(false)
    }
  }

  async function deleteCorrection(id: string) {
    if (deletingCorrectionId) return
    setDeletingCorrectionId(id)
    setMessage(null)
    try {
      const res = await axios.delete('/api/club/chatbot-admin', { params: { id } })
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo eliminar')
      setCorrections((prev) => prev.filter((item) => item.id !== id))
      setMessage({ type: 'success', text: 'Corrección eliminada.' })
    } catch (error: any) {
      setMessage({
        type: 'error',
        text: error?.response?.data?.error || error?.message || 'No se pudo eliminar la corrección',
      })
    } finally {
      setDeletingCorrectionId(null)
    }
  }

  const tabButton = (id: Tab, label: string, Icon: React.ComponentType<{ className?: string }>) => (
    <button
      type="button"
      onClick={() => setTab(id)}
      className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-2 transition-colors ${
        tab === id
          ? 'bg-[var(--color-primary,#00F5D4)] text-black'
          : 'bg-white/5 text-zinc-300 hover:bg-white/10'
      }`}
    >
      <Icon className="w-4 h-4" /> {label}
    </button>
  )

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-white">Configuración del bot</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Horario normal semanal, excepciones para fechas especiales, promociones informativas y números que reciben
            avisos de atención humana. Estos cambios se guardan en el mismo lugar que en la landing.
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
            disabled={loading || saving || !dirty}
            onClick={() => void save()}
            className="px-4 py-2.5 rounded-xl bg-[var(--color-primary,#00F5D4)] text-black text-xs font-black flex items-center gap-2 disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> {saving ? 'Guardando…' : 'Guardar cambios'}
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

      <div className="flex flex-wrap gap-2">
        {tabButton('schedule', 'Horarios y excepciones', CalendarDays)}
        {tabButton('promotions', 'Promociones', Megaphone)}
        {tabButton('notifications', 'Avisos a humanos', Bell)}
        {tabButton('admin', 'Número autorizado', ShieldCheck)}
      </div>

      {loading ? (
        <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-8 text-sm text-zinc-400">
          Cargando configuración del bot…
        </div>
      ) : tab === 'schedule' && branches.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-8 text-sm text-zinc-400">
          No hay sedes activas disponibles para configurar.
        </div>
      ) : (
        <>
          {tab === 'schedule' && (
            <div>
              <span className="block text-xs font-bold uppercase tracking-widest text-zinc-400 mb-2">Sede</span>
              <div className="flex flex-wrap gap-2">
                {branches.map((branch) => (
                  <button
                    key={branch.id}
                    type="button"
                    onClick={() => setBranchId(branch.id)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold ${
                      branchId === branch.id
                        ? 'bg-white text-black'
                        : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    {branch.name}
                    {branch.isMain ? ' · Principal' : ''}
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'schedule' && branchSettings && (
            <div className="space-y-5">
              <section className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-4">
                <div>
                  <h2 className="text-lg font-black text-white">
                    Horario normal de {selectedBranch?.name || 'la sede'}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-1">
                    Este es el horario por defecto y se repite cada semana. Marca cada día como abierto o cerrado y ajusta
                    la hora de apertura y cierre.
                  </p>
                </div>
                <div className="space-y-3">
                  {WEEK_DAYS.map((day, index) => {
                    const range = branchSettings.hours[index] || ''
                    const { start, end } = hoursRange(range)
                    return (
                      <div key={day} className="rounded-xl border border-white/10 bg-black/25 p-3">
                        <label className="flex items-center gap-2 text-sm font-bold text-white">
                          <input
                            type="checkbox"
                            checked={!!range}
                            onChange={(event) => toggleDay(index, event.target.checked)}
                            className="w-4 h-4 accent-[var(--color-primary,#00F5D4)]"
                          />
                          {day}
                          <span className={`text-xs font-bold ${range ? 'text-emerald-300' : 'text-zinc-500'}`}>
                            {range ? 'Abierto' : 'Cerrado'}
                          </span>
                        </label>
                        {range && (
                          <div className="grid grid-cols-2 gap-3 mt-3 max-w-md">
                            <label className="text-xs text-zinc-400">
                              Apertura
                              <input
                                type="time"
                                value={start}
                                onChange={(event) => setDayTime(index, 'start', event.target.value)}
                                className={inputClass + ' mt-1'}
                              />
                            </label>
                            <label className="text-xs text-zinc-400">
                              Cierre
                              <input
                                type="time"
                                value={end}
                                onChange={(event) => setDayTime(index, 'end', event.target.value)}
                                className={inputClass + ' mt-1'}
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>

              <section className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-black text-white">Excepciones para fechas específicas</h2>
                    <p className="text-xs text-zinc-400 mt-1">
                      Para feriados o cambios de esta semana: un día cerrado o con horario especial. Aplica solo a la fecha
                      indicada; al pasar esa fecha el bot vuelve automáticamente al horario normal.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={branchSettings.exceptions.length >= 50}
                    onClick={addException}
                    className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Plus className="w-4 h-4" /> Añadir excepción
                  </button>
                </div>

                {branchSettings.exceptions.length === 0 ? (
                  <p className="text-sm text-zinc-500">No hay excepciones cargadas para esta sede.</p>
                ) : (
                  <div className="space-y-3">
                    {branchSettings.exceptions.map((exception, index) => {
                      const { start, end } = hoursRange(exception.hours || '')
                      return (
                        <div key={index} className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <label className="text-xs text-zinc-400">
                              Fecha
                              <input
                                type="date"
                                value={exception.date}
                                onChange={(event) => patchException(index, { date: event.target.value })}
                                className={inputClass + ' mt-1'}
                              />
                            </label>
                            <label className="flex items-center gap-2 text-sm font-bold text-white md:mt-6">
                              <input
                                type="checkbox"
                                checked={exception.closed}
                                onChange={(event) =>
                                  patchException(index, {
                                    closed: event.target.checked,
                                    hours: event.target.checked ? '' : exception.hours || '09:00-14:00',
                                  })
                                }
                                className="w-4 h-4 accent-[var(--color-primary,#00F5D4)]"
                              />
                              Cerrado todo el día
                            </label>
                            {!exception.closed && (
                              <div className="grid grid-cols-2 gap-3 md:col-span-2 max-w-md">
                                <label className="text-xs text-zinc-400">
                                  Apertura especial
                                  <input
                                    type="time"
                                    value={start}
                                    onChange={(event) =>
                                      patchException(index, { hours: `${event.target.value}-${end}` })
                                    }
                                    className={inputClass + ' mt-1'}
                                  />
                                </label>
                                <label className="text-xs text-zinc-400">
                                  Cierre especial
                                  <input
                                    type="time"
                                    value={end}
                                    onChange={(event) =>
                                      patchException(index, { hours: `${start}-${event.target.value}` })
                                    }
                                    className={inputClass + ' mt-1'}
                                  />
                                </label>
                              </div>
                            )}
                            <label className="text-xs text-zinc-400 md:col-span-2">
                              Nota opcional (ej. feriado, mantenimiento)
                              <input
                                type="text"
                                maxLength={100}
                                value={exception.note}
                                onChange={(event) => patchException(index, { note: event.target.value })}
                                className={inputClass + ' mt-1'}
                              />
                            </label>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeException(index)}
                            className="px-3 py-2 rounded-xl bg-red-500/10 text-red-300 hover:bg-red-500/20 text-xs font-bold flex items-center gap-1.5"
                          >
                            <Trash2 className="w-4 h-4" /> Quitar excepción
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'promotions' && (
            <section className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-white">Promociones del gimnasio</h2>
                  <p className="text-xs text-zinc-400 mt-1">
                    Promociones informativas del gimnasio (aplican a todas las sedes). No modifican los precios oficiales de
                    los planes; el bot las anuncia una sola vez al iniciar cada conversación.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={gymPromotions.length >= 20}
                  onClick={addPromotion}
                  className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
                >
                  <Plus className="w-4 h-4" /> Añadir promoción
                </button>
              </div>

              {gymPromotions.length === 0 ? (
                <p className="text-sm text-zinc-500">No hay promociones cargadas para el gimnasio.</p>
              ) : (
                <div className="space-y-3">
                  {gymPromotions.map((promotion, index) => (
                    <div key={index} className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3">
                        <label className="text-xs text-zinc-400">
                          Título
                          <input
                            type="text"
                            value={promotion.title}
                            maxLength={100}
                            onChange={(event) => patchPromotion(index, { title: event.target.value })}
                            placeholder="Ej. Semana de aniversario"
                            className={inputClass + ' mt-1'}
                          />
                        </label>
                        <div className="flex items-end gap-3">
                          <label className="flex items-center gap-2 text-xs font-bold text-white pb-2">
                            <input
                              type="checkbox"
                              checked={promotion.active}
                              onChange={(event) => patchPromotion(index, { active: event.target.checked })}
                              className="w-4 h-4 accent-[var(--color-primary,#00F5D4)]"
                            />
                            Activa
                          </label>
                          <button
                            type="button"
                            onClick={() => removePromotion(index)}
                            className="px-3 py-2 rounded-xl bg-red-500/10 text-red-300 hover:bg-red-500/20 text-xs font-bold flex items-center gap-1.5"
                          >
                            <Trash2 className="w-4 h-4" /> Quitar
                          </button>
                        </div>
                      </div>
                      <label className="block text-xs text-zinc-400">
                        Detalle
                        <textarea
                          value={promotion.description}
                          maxLength={300}
                          rows={2}
                          onChange={(event) => patchPromotion(index, { description: event.target.value })}
                          placeholder="Describe la promoción sin modificar el precio oficial del plan"
                          className={inputClass + ' mt-1'}
                        />
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="text-xs text-zinc-400">
                          Inicio
                          <input
                            type="date"
                            value={promotion.startDate}
                            onChange={(event) => patchPromotion(index, { startDate: event.target.value })}
                            className={inputClass + ' mt-1'}
                          />
                        </label>
                        <label className="text-xs text-zinc-400">
                          Fin
                          <input
                            type="date"
                            value={promotion.endDate}
                            min={promotion.startDate || undefined}
                            onChange={(event) => patchPromotion(index, { endDate: event.target.value })}
                            className={inputClass + ' mt-1'}
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {tab === 'notifications' && (
            <section className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-3">
              <div>
                <h2 className="text-lg font-black text-white">Avisos a humanos</h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Números de WhatsApp internos que recibirán un aviso cuando el bot derive una conversación a atención humana
                  o privacidad. También puedes editar esta lista en la landing → Configuración del bot.
                </p>
              </div>
              <label htmlFor="human-notify-phones" className="block text-xs font-bold uppercase tracking-widest text-zinc-400">
                Números de aviso (uno por línea o separados por coma)
              </label>
              <textarea
                id="human-notify-phones"
                value={notifyText}
                onChange={(event) => {
                  setNotifyText(event.target.value)
                  setMessage(null)
                }}
                rows={5}
                maxLength={400}
                placeholder={'Ej.\n593963410409'}
                className={inputClass + ' font-mono'}
              />
              <p className="text-xs text-zinc-500">
                Usa el número completo con código de país, solo dígitos (ej. 593963410409). El aviso se envía desde la
                instancia de WhatsApp del gimnasio a estos números.
              </p>
              <p className="text-xs text-zinc-500">Números detectados: {parsedNotifyPhones.length}</p>
            </section>
          )}

          {tab === 'admin' && (
            <div className="space-y-5">
              <section className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-3">
                <div>
                  <h2 className="text-lg font-black text-white">Número autorizado (número de pruebas)</h2>
                  <p className="text-xs text-zinc-400 mt-1">
                    Números internos que pueden corregir al bot desde WhatsApp. Desde ese número el bot reconoce
                    comandos como /corregir, /correcciones, /borrar y /reset; las correcciones guardadas se aplican en
                    las respuestas.
                  </p>
                </div>
                <label htmlFor="admin-phones" className="block text-xs font-bold uppercase tracking-widest text-zinc-400">
                  Números autorizados (uno por línea o separados por coma)
                </label>
                <textarea
                  id="admin-phones"
                  value={adminPhonesText}
                  onChange={(event) => {
                    setAdminPhonesText(event.target.value)
                    setMessage(null)
                  }}
                  rows={4}
                  maxLength={400}
                  placeholder={'Ej.\n593963410409'}
                  className={inputClass + ' font-mono'}
                />
                <p className="text-xs text-zinc-500">
                  Usa el número completo con código de país, solo dígitos. Ese número no se registra como socio ni pasa a
                  atención humana: siempre conversa con el bot.
                </p>
                <p className="text-xs text-zinc-500">Números detectados: {parsedAdminPhones.length}</p>
                <button
                  type="button"
                  disabled={savingAdmin || loading || !adminDirty}
                  onClick={() => void saveAdminPhones()}
                  className="px-4 py-2.5 rounded-xl bg-[var(--color-primary,#00F5D4)] text-black text-xs font-black flex items-center gap-2 disabled:opacity-50"
                >
                  <Save className="w-4 h-4" /> {savingAdmin ? 'Guardando…' : 'Guardar número autorizado'}
                </button>
              </section>

              <section className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-3">
                <div>
                  <h2 className="text-lg font-black text-white">Correcciones guardadas</h2>
                  <p className="text-xs text-zinc-400 mt-1">
                    El bot las aplica como reglas del negocio; no cambian precios oficiales ni horarios oficiales. Desde
                    el número autorizado puedes agregarlas con /corregir &lt;instrucción&gt;.
                  </p>
                </div>
                {corrections.length === 0 ? (
                  <p className="text-sm text-zinc-400">No hay correcciones guardadas.</p>
                ) : (
                  <div className="space-y-2">
                    {corrections.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-white/10 bg-black/25 p-3 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm text-white whitespace-pre-wrap break-words">{item.text}</p>
                          <p className="text-[11px] text-zinc-500 font-mono mt-1">
                            #{item.id.slice(0, 8)} · {new Date(item.createdAt).toLocaleString('es-EC')}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={deletingCorrectionId === item.id}
                          onClick={() => void deleteCorrection(item.id)}
                          className="shrink-0 px-3 py-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-300 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />{' '}
                          {deletingCorrectionId === item.id ? 'Eliminando…' : 'Eliminar'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          <div className="flex items-center gap-3 text-xs text-zinc-500">
            <span>v{version}</span>
            <span>{dirty ? '· Cambios sin guardar' : '· Al día'}</span>
          </div>
        </>
      )}
    </div>
  )
}
