'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Megaphone, Plus, RefreshCw, Save, Trash2 } from 'lucide-react'

type BranchPromotion = {
  title: string
  description: string
  startDate: string
  endDate: string
  active: boolean
}

type BranchSettings = {
  branchId: string
  hours: string[]
  exceptions: Array<{ date: string; closed: boolean; hours: string; note: string }>
  promotions: BranchPromotion[]
}

type BranchInfo = {
  id: string
  name: string
  code: string
  isMain: boolean
}

export default function ClubPromocionesPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [version, setVersion] = useState(0)
  const [branches, setBranches] = useState<BranchInfo[]>([])
  const [settingsBranches, setSettingsBranches] = useState<BranchSettings[]>([])
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  async function load() {
    setLoading(true)
    setMessage(null)
    try {
      const res = await axios.get('/api/club/chatbot-promotions')
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo cargar la configuración')
      setVersion(Number(res.data.version) || 0)
      setBranches(res.data.branches || [])
      setSettingsBranches(res.data.settings?.branches || [])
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

  function patchBranch(branchId: string, patch: Partial<BranchSettings>) {
    setSettingsBranches((prev) =>
      prev.map((branch) => (branch.branchId === branchId ? { ...branch, ...patch } : branch))
    )
  }

  function addPromotion(branchId: string) {
    setSettingsBranches((prev) =>
      prev.map((branch) =>
        branch.branchId === branchId
          ? {
              ...branch,
              promotions: [
                ...branch.promotions,
                { title: '', description: '', startDate: '', endDate: '', active: true },
              ],
            }
          : branch
      )
    )
  }

  function patchPromotion(branchId: string, index: number, change: Partial<BranchPromotion>) {
    setSettingsBranches((prev) =>
      prev.map((branch) =>
        branch.branchId === branchId
          ? {
              ...branch,
              promotions: branch.promotions.map((promo, i) =>
                i === index ? { ...promo, ...change } : promo
              ),
            }
          : branch
      )
    )
  }

  function removePromotion(branchId: string, index: number) {
    setSettingsBranches((prev) =>
      prev.map((branch) =>
        branch.branchId === branchId
          ? { ...branch, promotions: branch.promotions.filter((_, i) => i !== index) }
          : branch
      )
    )
  }

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      const res = await axios.put('/api/club/chatbot-promotions', {
        version,
        branches: settingsBranches,
      })
      if (!res.data?.success) throw new Error(res.data?.error || 'No se pudo guardar')
      setVersion(Number(res.data.version) || version + 1)
      setSettingsBranches(res.data.settings?.branches || settingsBranches)
      setMessage({ type: 'success', text: 'Promociones guardadas. El bot las anunciará al iniciar la próxima conversación.' })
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
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-white flex items-center gap-2">
            <Megaphone className="w-7 h-7 text-[var(--color-primary,#00F5D4)]" />
            Promociones del bot
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Promociones informativas por sede. No modifican los precios oficiales de los planes. El bot las anuncia una sola vez al iniciar cada conversación.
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

      {loading ? (
        <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-8 text-sm text-zinc-400">
          Cargando promociones…
        </div>
      ) : settingsBranches.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-zinc-950/60 p-8 text-sm text-zinc-400">
          No hay sedes activas disponibles para configurar promociones.
        </div>
      ) : (
        <div className="space-y-5">
          {branches.map((branch) => {
            const branchSettings = settingsBranches.find((item) => item.branchId === branch.id)
            if (!branchSettings) return null
            return (
              <section
                key={branch.id}
                className="rounded-2xl border border-white/10 bg-[var(--bg-card,#05101C)] p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <h2 className="text-lg font-black text-white">
                      {branch.name}
                      {branch.isMain ? <span className="ml-2 text-[10px] uppercase text-zinc-400">Principal</span> : null}
                    </h2>
                    <p className="text-xs text-zinc-500">
                      {branchSettings.promotions.length} promoción(es) · vigencia evaluada en fecha de Ecuador
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={branchSettings.promotions.length >= 20}
                    onClick={() => addPromotion(branch.id)}
                    className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Plus className="w-4 h-4" /> Añadir promoción
                  </button>
                </div>

                {branchSettings.promotions.length === 0 ? (
                  <p className="text-sm text-zinc-500">No hay promociones cargadas para esta sede.</p>
                ) : (
                  <div className="space-y-3">
                    {branchSettings.promotions.map((promotion, index) => (
                      <div key={index} className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3">
                          <div>
                            <label className="block text-[11px] font-bold uppercase tracking-widest text-zinc-400 mb-1">
                              Título
                            </label>
                            <input
                              type="text"
                              value={promotion.title}
                              maxLength={100}
                              onChange={(e) => patchPromotion(branch.id, index, { title: e.target.value })}
                              placeholder="Ej. Semana de aniversario"
                              className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
                            />
                          </div>
                          <div className="flex items-end gap-3">
                            <label className="flex items-center gap-2 text-xs font-bold text-white pb-2">
                              <input
                                type="checkbox"
                                checked={promotion.active}
                                onChange={(e) => patchPromotion(branch.id, index, { active: e.target.checked })}
                                className="w-4 h-4 accent-[var(--color-primary,#00F5D4)]"
                              />
                              Activa
                            </label>
                            <button
                              type="button"
                              onClick={() => removePromotion(branch.id, index)}
                              className="px-3 py-2 rounded-xl bg-red-500/10 text-red-300 hover:bg-red-500/20 text-xs font-bold flex items-center gap-1.5"
                            >
                              <Trash2 className="w-4 h-4" /> Quitar
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold uppercase tracking-widest text-zinc-400 mb-1">
                            Detalle
                          </label>
                          <textarea
                            value={promotion.description}
                            maxLength={300}
                            rows={2}
                            onChange={(e) => patchPromotion(branch.id, index, { description: e.target.value })}
                            placeholder="Describe la promoción sin modificar el precio oficial del plan"
                            className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-bold uppercase tracking-widest text-zinc-400 mb-1">
                              Inicio
                            </label>
                            <input
                              type="date"
                              value={promotion.startDate}
                              onChange={(e) => patchPromotion(branch.id, index, { startDate: e.target.value })}
                              className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold uppercase tracking-widest text-zinc-400 mb-1">
                              Fin
                            </label>
                            <input
                              type="date"
                              value={promotion.endDate}
                              min={promotion.startDate || undefined}
                              onChange={(e) => patchPromotion(branch.id, index, { endDate: e.target.value })}
                              className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
