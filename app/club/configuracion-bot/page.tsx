'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import {
  Bell,
  CalendarDays,
  Megaphone,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Store,
  Trash2,
} from 'lucide-react'

const WEEK_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'] as const
const CLASS_DAY_SHORT = ['L', 'M', 'X', 'J', 'V', 'S', 'D']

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

type PlanInfo = {
  id: string
  name: string
  price: string | number
  durationDays: number
  isActive?: boolean
  branchId?: string | null
}

type AdminCorrection = {
  id: string
  text: string
  createdAt: string
}

type Tab = 'plans' | 'schedule' | 'promotions' | 'notifications' | 'admin'

const inputClass =
  'block w-full mt-2 bg-black/40 border border-white/50 rounded-lg px-3 py-3 focus:outline-none'
const smallButton = 'min-h-11 px-4 rounded-lg bg-white/10 text-white font-bold hover:bg-white/20 disabled:opacity-60'
const primaryColor = 'var(--color-primary,#FFD700)'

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

function normalizeNotifyPhones(list: string[]): string[] {
  return Array.from(
    new Set(
      list
        .map((value) => value.replace(/\D/g, ''))
        .filter((digits) => /^\d{7,15}$/.test(digits))
    )
  ).slice(0, 20)
}

function parseNotifyPhones(text: string): string[] {
  return normalizeNotifyPhones(text.split(/[\n,;]+/).filter(Boolean))
}

function isValidNotifyPhone(value: string): boolean {
  return /^\d{7,15}$/.test(value.replace(/\D/g, ''))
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

function planAppliesToBranch(plan: PlanInfo, branchId: string): boolean {
  if (!plan.branchId || !plan.branchId.trim()) return true
  return plan.branchId
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .includes(branchId)
}

export default function ClubConfiguracionBotPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [version, setVersion] = useState(0)
  const [branches, setBranches] = useState<BranchInfo[]>([])
  const [plans, setPlans] = useState<PlanInfo[]>([])
  const [settingsBranches, setSettingsBranches] = useState<BranchSettings[]>([])
  const [branchId, setBranchId] = useState('')
  const [tab, setTab] = useState<Tab>('plans')
  const [notifyNumbers, setNotifyNumbers] = useState<string[]>([])
  const [notifyDraft, setNotifyDraft] = useState('')
  const [notifyError, setNotifyError] = useState('')
  const [adminPhonesText, setAdminPhonesText] = useState('')
  const [savedAdminPhones, setSavedAdminPhones] = useState<string[]>([])
  const [corrections, setCorrections] = useState<AdminCorrection[]>([])
  const [savingAdmin, setSavingAdmin] = useState(false)
  const [deletingCorrectionId, setDeletingCorrectionId] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState('')
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const parsedNotifyPhones = normalizeNotifyPhones(notifyNumbers)
  const parsedAdminPhones = parseNotifyPhones(adminPhonesText)
  const adminDirty = JSON.stringify(parsedAdminPhones) !== JSON.stringify(savedAdminPhones)
  const dirty =
    !loading &&
    snapshot !== JSON.stringify({ branches: settingsBranches, humanNotifyPhones: parsedNotifyPhones })
  const selectedBranch = branches.find((branch) => branch.id === branchId) ?? null
  const branchSettings = settingsBranches.find((item) => item.branchId === branchId) ?? emptyBranchSettings(branchId)
  const gymPromotions = settingsBranches[0]?.promotions ?? []
  const branchPlans = plans
    .filter((plan) => plan.isActive !== false && planAppliesToBranch(plan, branchId))
    .map((plan) => ({ ...plan, price: Number(plan.price).toFixed(2) }))

  async function load() {
    setLoading(true)
    setMessage(null)
    try {
      const [res, plansRes] = await Promise.all([
        axios.get('/api/club/chatbot-promotions'),
        axios.get('/api/club/plans', { params: { branchId: 'all' } }).catch(() => null),
      ])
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
      setPlans(Array.isArray(plansRes?.data?.plans) ? plansRes.data.plans : [])
      setSettingsBranches(nextSettings)
      setBranchId((current) =>
        current && nextBranches.some((branch) => branch.id === current)
          ? current
          : (nextBranches[0]?.id ?? '')
      )
      setNotifyNumbers(phones)
      setNotifyDraft('')
      setNotifyError('')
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

  function setHours(index: number, value: string) {
    patchBranch(branchId, {
      hours: branchSettings.hours.map((item, i) => (i === index ? value : item)),
    })
  }

  function patchException(index: number, change: Partial<ScheduleException>) {
    patchBranch(branchId, {
      exceptions: branchSettings.exceptions.map((item, i) => (i === index ? { ...item, ...change } : item)),
    })
  }

  function addClassSchedule() {
    patchBranch(branchId, {
      classes: [...branchSettings.classes, { name: '', days: [0, 1, 2, 3, 4], hours: '', note: '' }],
    })
  }

  function patchClassSchedule(index: number, change: Partial<ClassSchedule>) {
    patchBranch(branchId, {
      classes: branchSettings.classes.map((item, i) => (i === index ? { ...item, ...change } : item)),
    })
  }

  function toggleClassDay(index: number, day: number) {
    const current = branchSettings.classes[index]
    if (!current) return
    const days = current.days.includes(day)
      ? current.days.filter((value) => value !== day)
      : [...current.days, day].sort((a, b) => a - b)
    patchClassSchedule(index, { days })
  }

  function removeClassSchedule(index: number) {
    patchBranch(branchId, {
      classes: branchSettings.classes.filter((_, i) => i !== index),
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

  function addNotifyNumber() {
    const digits = notifyDraft.replace(/\D/g, '')
    if (!isValidNotifyPhone(digits)) {
      setNotifyError('Ingresa un número válido con código de país, solo dígitos (7 a 15 dígitos).')
      return
    }
    if (notifyNumbers.includes(digits)) {
      setNotifyError('Ese número ya está en la lista.')
      return
    }
    if (notifyNumbers.length >= 20) {
      setNotifyError('Máximo 20 números de aviso.')
      return
    }
    setNotifyNumbers((current) => [...current, digits])
    setNotifyDraft('')
    setNotifyError('')
    setMessage(null)
  }

  function updateNotifyNumber(index: number, value: string) {
    const digits = value.replace(/\D/g, '')
    setNotifyNumbers((current) => current.map((item, i) => (i === index ? digits : item)))
    setNotifyError('')
    setMessage(null)
  }

  function removeNotifyNumber(index: number) {
    setNotifyNumbers((current) => current.filter((_, i) => i !== index))
    setNotifyError('')
    setMessage(null)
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
      setNotifyNumbers(savedPhones)
      setNotifyDraft('')
      setNotifyError('')
      setSnapshot(JSON.stringify({ branches: savedBranches, humanNotifyPhones: savedPhones }))
      setMessage({
        type: 'success',
        text: 'Configuración del bot guardada. Los horarios, excepciones, disciplinas, promociones y avisos ya están activos.',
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
      key={id}
      className="tab"
      aria-pressed={tab === id}
      onClick={() => {
        setTab(id)
        setMessage(null)
      }}
    >
      <Icon className="w-4 h-4" /> {label}
    </button>
  )

  return (
    <div className="p-6 md:p-8 max-w-5xl mx-auto">
      <section className="catalog rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-4 md:p-6 mb-6">
        <div className="flex flex-wrap gap-3 justify-between items-center">
          <h2 className="font-display text-3xl uppercase flex gap-3 items-center text-white">
            <Store className="w-7 h-7" style={{ color: primaryColor }} />
            Configuración del bot
          </h2>
          <span className="font-bold text-xs uppercase tracking-widest" style={{ color: primaryColor }}>
            En línea
          </span>
        </div>
        <p className="mt-2 text-sm text-white/70">
          Configuración sencilla por sede: horarios, excepciones por día o feriado, disciplinas, promociones informativas,
          vista de planes oficiales y números que reciben avisos de atención humana. Los precios se administran en el panel
          de administración; aquí no se editan importes ni instrucciones de IA.
        </p>

        {message && (
          <div
            role={message.type === 'error' ? 'alert' : 'status'}
            className={`mt-4 rounded-lg border px-4 py-3 text-sm font-bold ${
              message.type === 'error'
                ? 'border-red-400/30 bg-red-400/10 text-red-300'
                : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
            }`}
          >
            {message.text}
          </div>
        )}

        {loading ? (
          <p role="status" className="my-4 text-sm text-white/70">
            Cargando configuración del bot…
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2 my-5 border-b border-white/10">
              {tabButton('plans', 'Planes oficiales', Store)}
              {tabButton('schedule', 'Horarios y excepciones', CalendarDays)}
              {tabButton('promotions', 'Promociones', Megaphone)}
              {tabButton('notifications', 'Avisos a humanos', Bell)}
              {tabButton('admin', 'Número autorizado', ShieldCheck)}
            </div>

            {tab !== 'admin' && (
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  void save()
                }}
              >
                <fieldset disabled={saving} className="min-w-0">
                  {(tab === 'plans' || tab === 'schedule') && (
                    <div className="mt-5">
                      <span className="text-xs font-bold uppercase tracking-wider text-white/60">Sede</span>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {branches.length === 0 ? (
                          <p className="text-sm text-white/70">No hay sedes activas disponibles.</p>
                        ) : (
                          branches.map((branch) => (
                            <button
                              key={branch.id}
                              type="button"
                              aria-pressed={branchId === branch.id}
                              onClick={() => {
                                setBranchId(branch.id)
                                setMessage(null)
                              }}
                            >
                              {branch.name}
                              {branch.isMain ? ' · Matriz' : ''}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {tab === 'plans' && (
                    <div>
                      <p className="text-xs text-white/60 mb-3">
                        Solo lectura: los planes y precios oficiales se administran en el panel de administración. Las
                        promociones son informativas y no cambian estos precios.
                      </p>
                      {branchPlans.length > 0 ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {branchPlans.map((plan) => (
                            <div
                              key={plan.id}
                              className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/25 px-3 py-2"
                            >
                              <span className="min-w-0 truncate text-sm font-semibold text-white">{plan.name}</span>
                              <span className="shrink-0 flex items-center gap-3 text-sm">
                                <span className="text-xs text-white/55">{plan.durationDays} días</span>
                                <span className="font-bold" style={{ color: primaryColor }}>
                                  USD {plan.price}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-white/60">
                          No hay planes oficiales activos para {selectedBranch?.name || 'esta sede'}.
                        </p>
                      )}
                    </div>
                  )}

                  {tab === 'schedule' && (
                    <div>
                      <p className="text-xs text-white/60 mb-3">
                        Horario normal semanal de <strong className="text-white">{selectedBranch?.name}</strong> (se repite
                        cada semana). Marca abierto o cerrado y ajusta apertura y cierre.
                      </p>
                      <div className="rounded-xl border border-white/10 bg-black/25 divide-y divide-white/10">
                        {WEEK_DAYS.map((day, index) => {
                          const range = branchSettings.hours[index] || ''
                          const { start, end } = hoursRange(range)
                          return (
                            <div key={day} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                              <label className="flex items-center gap-2 min-h-9 w-28 text-sm font-semibold text-white">
                                <input
                                  type="checkbox"
                                  checked={!!range}
                                  onChange={(event) =>
                                    setHours(
                                      index,
                                      event.target.checked ? `${start}-${end}` : ''
                                    )
                                  }
                                />
                                {day}
                              </label>
                              {range ? (
                                <div className="flex items-center gap-2">
                                  <input
                                    type="time"
                                    aria-label={`Apertura ${day}`}
                                    title="Apertura"
                                    required
                                    className={inputClass + ' compact-input w-28'}
                                    value={start}
                                    onChange={(event) => setHours(index, `${event.target.value}-${end}`)}
                                  />
                                  <span className="text-xs text-white/40">a</span>
                                  <input
                                    type="time"
                                    aria-label={`Cierre ${day}`}
                                    title="Cierre"
                                    required
                                    className={inputClass + ' compact-input w-28'}
                                    value={end}
                                    onChange={(event) => setHours(index, `${start}-${event.target.value}`)}
                                  />
                                </div>
                              ) : (
                                <span className="text-xs text-white/45">Cerrado</span>
                              )}
                            </div>
                          )
                        })}
                      </div>

                      <div className="mt-5 flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-white">Excepciones por fecha</h3>
                          <p className="text-xs text-white/55">
                            Feriados o cambios de esta semana: solo aplican a esa fecha y luego vuelve el horario normal.
                          </p>
                        </div>
                        <button
                          type="button"
                          className="compact-btn"
                          disabled={branchSettings.exceptions.length >= 50}
                          onClick={() =>
                            patchBranch(branchId, {
                              exceptions: [
                                ...branchSettings.exceptions,
                                { date: '', closed: true, hours: '', note: '' },
                              ],
                            })
                          }
                        >
                          <Plus size={15} /> Añadir fecha
                        </button>
                      </div>

                      {branchSettings.exceptions.length === 0 ? (
                        <p className="mt-2 text-xs text-white/45">Sin excepciones cargadas para esta sede.</p>
                      ) : (
                        <div className="mt-2 space-y-2">
                          {branchSettings.exceptions.map((exception, index) => {
                            const { start, end } = hoursRange(exception.hours || '')
                            return (
                              <div
                                key={index}
                                className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-black/25 p-2"
                              >
                                <input
                                  className={inputClass + ' compact-input w-36'}
                                  type="date"
                                  aria-label="Fecha de la excepción"
                                  required
                                  value={exception.date}
                                  onChange={(event) => patchException(index, { date: event.target.value })}
                                />
                                <label className="flex items-center gap-1.5 min-h-9 text-xs font-semibold text-white">
                                  <input
                                    type="checkbox"
                                    checked={exception.closed}
                                    onChange={(event) =>
                                      patchException(index, {
                                        closed: event.target.checked,
                                        hours: event.target.checked ? '' : exception.hours || '09:00-14:00',
                                      })
                                    }
                                  />
                                  Cerrado
                                </label>
                                {!exception.closed && (
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      className={inputClass + ' compact-input w-24'}
                                      type="time"
                                      aria-label="Apertura especial"
                                      title="Apertura especial"
                                      required
                                      value={start}
                                      onChange={(event) =>
                                        patchException(index, { hours: `${event.target.value}-${end}` })
                                      }
                                    />
                                    <span className="text-xs text-white/40">a</span>
                                    <input
                                      className={inputClass + ' compact-input w-24'}
                                      type="time"
                                      aria-label="Cierre especial"
                                      title="Cierre especial"
                                      required
                                      value={end}
                                      onChange={(event) =>
                                        patchException(index, { hours: `${start}-${event.target.value}` })
                                      }
                                    />
                                  </div>
                                )}
                                <input
                                  className={inputClass + ' compact-input grow-input'}
                                  maxLength={100}
                                  placeholder="Nota (opcional)"
                                  aria-label="Nota de la excepción"
                                  value={exception.note}
                                  onChange={(event) => patchException(index, { note: event.target.value })}
                                />
                                <button
                                  type="button"
                                  className="compact-icon text-red-300 hover:text-red-200"
                                  aria-label="Quitar excepción"
                                  title="Quitar excepción"
                                  onClick={() =>
                                    patchBranch(branchId, {
                                      exceptions: branchSettings.exceptions.filter((_, i) => i !== index),
                                    })
                                  }
                                >
                                  <Trash2 size={16} />
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      )}

                      <div className="mt-5 flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-white">Horarios de disciplinas / clases</h3>
                          <p className="text-xs text-white/55">
                            Ej. MMA, Bailoterapia, Calistenia, Funcional, Bodypump o Spa. Escribe los horarios separados por
                            coma.
                          </p>
                        </div>
                        <button
                          type="button"
                          className="compact-btn"
                          disabled={branchSettings.classes.length >= 50}
                          onClick={addClassSchedule}
                        >
                          <Plus size={15} /> Añadir disciplina
                        </button>
                      </div>

                      {branchSettings.classes.length === 0 ? (
                        <p className="mt-2 text-xs text-white/45">Sin horarios de disciplinas cargados para esta sede.</p>
                      ) : (
                        <div className="mt-2 space-y-2">
                          {branchSettings.classes.map((cls, index) => (
                            <div
                              key={index}
                              className="rounded-lg border border-white/10 bg-black/25 p-2 space-y-2"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  className={inputClass + ' compact-input grow-input min-w-[10rem]'}
                                  maxLength={60}
                                  placeholder="Disciplina (ej. MMA)"
                                  aria-label="Nombre de la disciplina"
                                  value={cls.name}
                                  onChange={(event) => patchClassSchedule(index, { name: event.target.value })}
                                />
                                <input
                                  className={inputClass + ' compact-input grow-input min-w-[14rem]'}
                                  placeholder="Horarios: 16:00-17:00, 17:00-18:00"
                                  aria-label="Horarios de la disciplina"
                                  value={cls.hours}
                                  onChange={(event) => patchClassSchedule(index, { hours: event.target.value })}
                                />
                                <button
                                  type="button"
                                  className="compact-icon text-red-300 hover:text-red-200"
                                  aria-label="Quitar disciplina"
                                  title="Quitar disciplina"
                                  onClick={() => removeClassSchedule(index)}
                                >
                                  <Trash2 size={16} />
                                </button>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {WEEK_DAYS.map((day, dayIndex) => (
                                  <button
                                    key={day}
                                    type="button"
                                    aria-pressed={cls.days.includes(dayIndex)}
                                    title={day}
                                    onClick={() => toggleClassDay(index, dayIndex)}
                                    className="compact-btn"
                                  >
                                    {CLASS_DAY_SHORT[dayIndex]}
                                  </button>
                                ))}
                                <input
                                  className={inputClass + ' compact-input grow-input min-w-[8rem]'}
                                  maxLength={100}
                                  placeholder="Nota (opcional)"
                                  aria-label="Nota de la disciplina"
                                  value={cls.note}
                                  onChange={(event) => patchClassSchedule(index, { note: event.target.value })}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {tab === 'promotions' && (
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <p className="text-xs text-white/60">
                          Promociones informativas <strong className="text-white">del gimnasio</strong> (aplican a todas
                          las sedes). No cambian precios oficiales; el bot las anuncia al iniciar la conversación.
                        </p>
                        <button
                          type="button"
                          className="compact-btn"
                          disabled={gymPromotions.length >= 20}
                          onClick={addPromotion}
                        >
                          <Plus size={15} /> Añadir promoción
                        </button>
                      </div>

                      {gymPromotions.length === 0 ? (
                        <p className="text-xs text-white/45">Sin promociones cargadas para el gimnasio.</p>
                      ) : (
                        <div className="space-y-2">
                          {gymPromotions.map((promotion, index) => (
                            <div key={index} className="rounded-lg border border-white/10 bg-black/25 p-3 space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  className={inputClass + ' compact-input grow-input'}
                                  maxLength={100}
                                  required
                                  placeholder="Título"
                                  aria-label="Título de la promoción"
                                  value={promotion.title}
                                  onChange={(event) => patchPromotion(index, { title: event.target.value })}
                                />
                                <label className="flex items-center gap-1.5 min-h-9 text-xs font-semibold text-white">
                                  <input
                                    type="checkbox"
                                    checked={promotion.active}
                                    onChange={(event) => patchPromotion(index, { active: event.target.checked })}
                                  />
                                  Activa
                                </label>
                                <button
                                  type="button"
                                  className="compact-icon text-red-300 hover:text-red-200"
                                  aria-label="Quitar promoción"
                                  title="Quitar promoción"
                                  onClick={() => removePromotion(index)}
                                >
                                  <Trash2 size={16} />
                                </button>
                              </div>
                              <textarea
                                className={inputClass + ' compact-textarea'}
                                maxLength={300}
                                rows={2}
                                placeholder="Detalle"
                                aria-label="Detalle de la promoción"
                                value={promotion.description}
                                onChange={(event) => patchPromotion(index, { description: event.target.value })}
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="flex items-center gap-1.5 text-xs text-white/55">
                                  Desde
                                  <input
                                    className={inputClass + ' compact-input w-36'}
                                    type="date"
                                    required
                                    value={promotion.startDate}
                                    onChange={(event) => patchPromotion(index, { startDate: event.target.value })}
                                  />
                                </label>
                                <label className="flex items-center gap-1.5 text-xs text-white/55">
                                  Hasta
                                  <input
                                    className={inputClass + ' compact-input w-36'}
                                    type="date"
                                    required
                                    min={promotion.startDate || undefined}
                                    value={promotion.endDate}
                                    onChange={(event) => patchPromotion(index, { endDate: event.target.value })}
                                  />
                                </label>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {tab === 'notifications' && (
                    <div>
                      <p className="text-xs text-white/60 mb-3">
                        Números de WhatsApp internos que reciben el aviso cuando el bot deriva a atención humana o privacidad.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="tel"
                          inputMode="numeric"
                          id="new-human-notify-phone"
                          className={inputClass + ' compact-input grow-input font-mono'}
                          value={notifyDraft}
                          onChange={(event) => {
                            setNotifyDraft(event.target.value.replace(/\D/g, ''))
                            setNotifyError('')
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              addNotifyNumber()
                            }
                          }}
                          maxLength={15}
                          placeholder="Ej. 593963410409"
                        />
                        <button
                          type="button"
                          className="compact-btn accent"
                          disabled={notifyNumbers.length >= 20}
                          onClick={addNotifyNumber}
                        >
                          <Plus size={15} /> Agregar
                        </button>
                      </div>
                      {notifyError && (
                        <p role="alert" className="mt-1 text-xs text-red-300">
                          {notifyError}
                        </p>
                      )}

                      {notifyNumbers.length === 0 ? (
                        <p className="mt-3 text-xs text-white/45">Aún no hay números de aviso.</p>
                      ) : (
                        <div className="mt-3 space-y-2">
                          {notifyNumbers.map((number, index) => (
                            <div key={index} className="flex items-center gap-2">
                              <input
                                type="tel"
                                inputMode="numeric"
                                className={inputClass + ' compact-input grow-input font-mono'}
                                maxLength={15}
                                aria-label={`Número de aviso ${index + 1}`}
                                value={number}
                                onChange={(event) => updateNotifyNumber(index, event.target.value)}
                              />
                              <button
                                type="button"
                                className="compact-icon text-red-300 hover:text-red-200"
                                aria-label={`Quitar número ${index + 1}`}
                                title="Quitar número"
                                onClick={() => removeNotifyNumber(index)}
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <p className="mt-2 text-xs text-white/50">
                        Código de país, solo dígitos (ej. 593963410409). Máximo 20 números.
                      </p>
                    </div>
                  )}

                  <div className="mt-5 border-t border-white/20 pt-4 flex flex-wrap items-center gap-3">
                    <button type="submit" className="accent" disabled={!dirty || saving}>
                      <Save size={16} /> {saving ? 'Guardando…' : 'Guardar cambios'}
                    </button>
                    <button type="button" className={smallButton} onClick={() => void load()} disabled={saving}>
                      <RefreshCw size={16} /> Recargar
                    </button>
                    <span className="text-xs text-white/60">
                      v{version}
                      {dirty ? ' · Sin guardar' : ' · Al día'}
                    </span>
                  </div>
                </fieldset>
              </form>
            )}

            {tab === 'admin' && (
              <div className="space-y-5">
                <div className="space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Número autorizado (número de pruebas)</h3>
                    <p className="text-xs text-white/60 mt-1">
                      Números internos que pueden corregir al bot desde WhatsApp. Desde ese número el bot reconoce comandos
                      como /corregir, /correcciones, /borrar y /reset; las correcciones guardadas se aplican en las
                      respuestas.
                    </p>
                  </div>
                  <label
                    htmlFor="admin-phones"
                    className="block text-xs font-bold uppercase tracking-widest text-white/60"
                  >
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
                  <p className="text-xs text-white/50">
                    Usa el número completo con código de país, solo dígitos. Ese número no se registra como socio ni pasa a
                    atención humana: siempre conversa con el bot. Si el número ya pertenece a un cliente registrado con
                    cédula, se le aplica el aviso de privacidad como a cualquier cliente.
                  </p>
                  <p className="text-xs text-white/50">Números detectados: {parsedAdminPhones.length}</p>
                  <button
                    type="button"
                    disabled={savingAdmin || !adminDirty}
                    onClick={() => void saveAdminPhones()}
                    className="accent"
                  >
                    <Save size={16} /> {savingAdmin ? 'Guardando…' : 'Guardar número autorizado'}
                  </button>
                </div>

                <div className="space-y-3 border-t border-white/10 pt-4">
                  <div>
                    <h3 className="text-sm font-bold text-white">Correcciones guardadas</h3>
                    <p className="text-xs text-white/60 mt-1">
                      El bot las aplica como reglas del negocio; no cambian precios oficiales ni horarios oficiales. Desde
                      el número autorizado puedes agregarlas con /corregir &lt;instrucción&gt;.
                    </p>
                  </div>
                  {corrections.length === 0 ? (
                    <p className="text-sm text-white/50">No hay correcciones guardadas.</p>
                  ) : (
                    <div className="space-y-2">
                      {corrections.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-lg border border-white/10 bg-black/25 p-3 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-sm text-white whitespace-pre-wrap break-words">{item.text}</p>
                            <p className="text-[11px] text-white/45 font-mono mt-1">
                              #{item.id.slice(0, 8)} · {new Date(item.createdAt).toLocaleString('es-EC')}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={deletingCorrectionId === item.id}
                            onClick={() => void deleteCorrection(item.id)}
                            className="compact-btn text-red-300 hover:text-red-200"
                          >
                            <Trash2 size={15} />{' '}
                            {deletingCorrectionId === item.id ? 'Eliminando…' : 'Eliminar'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border-t border-white/20 pt-4">
                  <button type="button" className={smallButton} onClick={() => void load()} disabled={loading}>
                    <RefreshCw size={16} /> Recargar
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
