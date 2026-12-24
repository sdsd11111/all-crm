'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { History, RefreshCw, Filter } from 'lucide-react'

interface AuditEntry {
  id: string
  actorType: string
  actorId: string | null
  actorRole: string
  actorName?: string
  actorUsername?: string | null
  branchId: string | null
  branchName?: string | null
  action: string
  entityType: string | null
  entityId: string | null
  result: string
  metadata: Record<string, unknown> | null
  createdAt: string
}

interface ActorOption {
  key: string
  name: string
  role: string
  username: string | null
}

const ACTION_LABELS: Record<string, string> = {
  AUTH_LOGIN: 'Ingreso al sistema',
  BRANCH_CREATE: 'Creó sede',
  BRANCH_SWITCH: 'Cambió de sede',
  CONFIG_UPDATE: 'Cambió configuración',
  CHATBOT_PROMOTIONS_UPDATE: 'Editó promociones del bot',
  CHATBOT_SCHEDULE_UPDATE: 'Editó horarios y excepciones del bot',
  CHATBOT_NOTIFICATIONS_UPDATE: 'Editó números de aviso a humanos',
  CHATBOT_ADMIN_PHONES_UPDATE: 'Editó números autorizados del bot',
  CHATBOT_CORRECTION_SAVE: 'Guardó corrección del bot',
  CHATBOT_CORRECTION_DELETE: 'Eliminó corrección del bot',
  PLAN_CREATE: 'Creó plan',
  PLAN_UPDATE: 'Editó plan',
  PLAN_DELETE: 'Eliminó plan',
  COACH_CREATE: 'Creó personal',
  COACH_UPDATE: 'Editó personal',
  COACH_DELETE: 'Eliminó personal',
  PAYMENT_APPROVE: 'Aprobó membresía / pago',
  PAYMENT_REJECT: 'Rechazó membresía / pago',
  WALLET_REDEEM: 'Canjeó billetera',
  FRIEND_PASS_REDEEM: 'Canjeó pase de amigo',
  WEBHOOK_SETUP: 'Configuró webhook',
  WHATSAPP_LOGOUT: 'Desconectó WhatsApp',
  STAFF_CREATE: 'Creó usuario',
  STAFF_UPDATE: 'Editó usuario',
  STAFF_DEACTIVATE: 'Desactivó usuario',
}

const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Administrador',
  ADMIN: 'Administrador',
  MANAGER: 'Usuario',
  SYSTEM: 'Sistema',
}

function actionLabel(action: string, metadata?: Record<string, unknown> | null): string {
  const meta = metadata || {}
  if (action === 'PAYMENT_APPROVE') {
    if (meta.type === 'MEMBERSHIP') return 'Aprobó membresía'
    if (meta.type === 'RETAIL') return 'Aprobó compra en barra'
  }
  if (action === 'PAYMENT_REJECT') {
    if (meta.type === 'MEMBERSHIP') return 'Rechazó membresía'
    if (meta.type === 'RETAIL') return 'Rechazó compra en barra'
  }
  return ACTION_LABELS[action] || action
}

function money(value: unknown): string {
  const n = Number(value)
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : '—'
}

function detailLines(log: AuditEntry): string[] {
  const m = (log.metadata || {}) as Record<string, any>
  const lines: string[] = []

  switch (log.action) {
    case 'PAYMENT_APPROVE': {
      if (m.customerName) lines.push(`Socio: ${m.customerName}`)
      if (m.planName) lines.push(`Plan: ${m.planName}`)
      if (m.amount !== undefined) lines.push(`Monto: ${money(m.amount)}`)
      const payerCashback = Number(m.cashbackPayerAmt ?? m.cashbackAmt ?? 0)
      const referrerCashback = Number(m.cashbackReferrerAmt ?? 0)
      if (referrerCashback > 0) {
        lines.push(`Cashback a referido: ${money(referrerCashback)}${m.referrerName ? ` (${m.referrerName})` : ''}`)
      } else if (payerCashback > 0) {
        lines.push(`Cashback a pagador: ${money(payerCashback)}`)
      } else {
        lines.push('Cashback: $0.00')
      }
      if (m.isCouplePlan) lines.push(`Plan pareja con: ${m.partnerName || '—'}`)
      if (Number(m.cashbackPartnerAmt ?? 0) > 0) {
        lines.push(`Cashback a pareja: ${money(m.cashbackPartnerAmt)}`)
      }
      break
    }
    case 'CHATBOT_PROMOTIONS_UPDATE': {
      lines.push(`Origen: ${m.source === 'LANDING' ? 'Landing' : 'Panel ALLCRM'}`)
      if (Array.isArray(m.after)) {
        const total = m.after.reduce((sum: number, item: any) => sum + Number(item?.count ?? 0), 0)
        lines.push(`Promociones guardadas: ${total}`)
      }
      break
    }
    case 'CHATBOT_SCHEDULE_UPDATE': {
      lines.push(`Origen: ${m.source === 'LANDING' ? 'Landing' : 'Panel ALLCRM'}`)
      if (Array.isArray(m.after)) {
        const openDays = m.after.reduce((sum: number, item: any) => sum + Number(item?.openDays ?? 0), 0)
        const exceptions = m.after.reduce((sum: number, item: any) => sum + Number(item?.exceptions ?? 0), 0)
        lines.push(`Días abiertos configurados: ${openDays}`)
        lines.push(`Excepciones por fecha: ${exceptions}`)
      }
      break
    }
    case 'CHATBOT_NOTIFICATIONS_UPDATE': {
      lines.push(`Origen: ${m.source === 'LANDING' ? 'Landing' : 'Panel ALLCRM'}`)
      if (m.afterCount !== undefined) lines.push(`Números de aviso: ${m.afterCount}`)
      break
    }
    case 'CHATBOT_ADMIN_PHONES_UPDATE': {
      lines.push(`Origen: ${m.source === 'LANDING' ? 'Landing' : 'Panel ALLCRM'}`)
      if (m.afterCount !== undefined) lines.push(`Números autorizados: ${m.afterCount}`)
      break
    }
    case 'CHATBOT_CORRECTION_SAVE':
    case 'CHATBOT_CORRECTION_DELETE': {
      lines.push(`Origen: ${m.source === 'WHATSAPP_ADMIN' ? 'WhatsApp número autorizado' : 'Panel ALLCRM'}`)
      if (typeof m.correctionId === 'string') lines.push(`Corrección: #${m.correctionId.slice(0, 8)}`)
      break
    }
    case 'PAYMENT_REJECT': {
      if (m.customerName) lines.push(`Socio: ${m.customerName}`)
      if (m.planName) lines.push(`Plan: ${m.planName}`)
      if (m.amount !== undefined) lines.push(`Monto: ${money(m.amount)}`)
      break
    }
    case 'WALLET_REDEEM': {
      if (m.customerName) lines.push(`Socio: ${m.customerName}`)
      if (m.amount !== undefined) lines.push(`Canje: ${money(m.amount)}`)
      if (m.description) lines.push(`Concepto: ${m.description}`)
      if (m.newBalance !== undefined) lines.push(`Saldo restante: ${money(m.newBalance)}`)
      break
    }
    case 'FRIEND_PASS_REDEEM': {
      if (m.friendName) lines.push(`Amigo: ${m.friendName}`)
      if (m.codigoPase) lines.push(`Pase: ${m.codigoPase}`)
      if (m.sponsorName) lines.push(`Socio que invita: ${m.sponsorName}`)
      if (m.leadSaved) lines.push('Registrado como lead en clientes')
      break
    }
    case 'PLAN_CREATE':
    case 'PLAN_UPDATE':
    case 'PLAN_DELETE': {
      if (m.name) lines.push(`Plan: ${m.name}`)
      if (m.price !== undefined) lines.push(`Precio: ${money(m.price)}`)
      if (m.durationDays !== undefined) lines.push(`Duración: ${m.durationDays} días`)
      if (m.cashbackAmount !== undefined) lines.push(`Cashback asignado: ${money(m.cashbackAmount)}`)
      if (m.previous?.price !== undefined && String(m.previous.price) !== String(m.price)) {
        lines.push(`Precio anterior: ${money(m.previous.price)}`)
      }
      if (
        m.previous?.cashbackAmount !== undefined &&
        String(m.previous.cashbackAmount) !== String(m.cashbackAmount)
      ) {
        lines.push(`Cashback anterior: ${money(m.previous.cashbackAmount)}`)
      }
      break
    }
    case 'CONFIG_UPDATE': {
      const labels: Record<string, string> = {
        referralCommPct: 'Cashback mensualidad (%)',
        storeReferralCommPct: 'Cashback tienda (%)',
        googleReviewUrl: 'URL reseñas Google',
        whatsappPhone: 'WhatsApp',
        primaryColor: 'Color primario',
        secondaryColor: 'Color secundario',
        logoUrl: 'Logo',
      }
      const changes = m.changes && typeof m.changes === 'object' ? m.changes : {}
      const entries = Object.entries(changes)
      if (entries.length > 0) {
        for (const [key, value] of entries) {
          const change = value as { from?: unknown; to?: unknown }
          lines.push(`${labels[key] || key}: ${change.from ?? '—'} → ${change.to ?? '—'}`)
        }
      } else if (Array.isArray(m.fields) && m.fields.length > 0) {
        lines.push(`Campos: ${m.fields.map((k: string) => labels[k] || k).join(', ')}`)
      }
      break
    }
    case 'STAFF_CREATE':
    case 'STAFF_UPDATE':
    case 'STAFF_DEACTIVATE': {
      if (m.name) lines.push(`Usuario: ${m.name}`)
      if (Array.isArray(m.branchIds) && m.branchIds.length > 0) {
        lines.push(`Sedes asignadas: ${m.branchIds.length}`)
      }
      if (Array.isArray(m.modules) && m.modules.length > 0) {
        lines.push(`Módulos: ${m.modules.join(', ')}`)
      }
      if (m.passwordChanged) lines.push('Cambió contraseña')
      break
    }
    case 'BRANCH_CREATE':
      if (m.name) lines.push(`Sede: ${m.name}${m.code ? ` (${m.code})` : ''}`)
      break
    case 'BRANCH_SWITCH':
      if (m.branchName) lines.push(`Cambió a sede: ${m.branchName}`)
      break
    case 'AUTH_LOGIN':
      lines.push(`Ingreso como ${ROLE_LABELS[log.actorRole] || log.actorRole}`)
      break
    default: {
      for (const [key, value] of Object.entries(m)) {
        if (value === null || value === undefined || value === '') continue
        if (typeof value === 'object') continue
        lines.push(`${key}: ${String(value)}`)
      }
    }
  }

  return lines
}

export default function AuditPage() {
  const [logs, setLogs] = useState<AuditEntry[]>([])
  const [actors, setActors] = useState<ActorOption[]>([])
  const [actions, setActions] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actorKey, setActorKey] = useState('')
  const [action, setAction] = useState('')
  const [branchId, setBranchId] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([])

  async function loadLogs(
    selectedActor: string,
    selectedAction: string,
    selectedBranch: string = branchId,
    from: string = dateFrom,
    to: string = dateTo
  ) {
    try {
      setLoading(true)
      setError('')
      const params = new URLSearchParams({ limit: '100' })
      if (selectedActor) params.set('actorKey', selectedActor)
      if (selectedAction) params.set('action', selectedAction)
      if (selectedBranch) params.set('branchId', selectedBranch)
      if (from) params.set('dateFrom', from)
      if (to) params.set('dateTo', to)
      const res = await axios.get(`/api/club/audit?${params.toString()}`)
      setLogs(res.data.logs || [])
      setActors(res.data.actors || [])
      setActions(res.data.actions || [])
      setBranches(res.data.branches || [])
    } catch (e: any) {
      setError(e.response?.data?.error || 'No se pudo cargar la auditoría')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadLogs(actorKey, action, branchId, dateFrom, dateTo)
  }, [actorKey, action, branchId, dateFrom, dateTo])

  function clearFilters() {
    setActorKey('')
    setAction('')
    setBranchId('')
    setDateFrom('')
    setDateTo('')
  }

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded bg-[var(--color-primary,#00F5D4)]/10 border border-[var(--color-primary,#00F5D4)]/30 text-[11px] font-black uppercase tracking-widest text-[var(--color-primary,#00F5D4)] mb-2">
            <History className="w-3.5 h-3.5" />
            Trazabilidad
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
            Auditoría
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Historial de quién hizo qué y cuándo: ingresos, cambios de usuarios, configuración, planes, pagos y billetera. Sin contraseñas ni tokens.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadLogs(actorKey, action, branchId, dateFrom, dateTo)}
          disabled={loading}
          className="px-4 py-2 rounded border border-white/10 text-xs font-bold text-zinc-300 hover:text-white flex items-center gap-2 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      <div className="flex flex-wrap gap-3 items-stretch sm:items-end rounded border border-white/10 bg-[var(--bg-card,#05101C)] p-4">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-zinc-400 shrink-0">
          <Filter className="w-3.5 h-3.5 text-[var(--color-primary,#00F5D4)]" />
          Filtros
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">
            Persona
          </label>
          <select
            value={actorKey}
            onChange={(e) => setActorKey(e.target.value)}
            className="w-full px-3 py-2 bg-black border border-white/10 rounded text-xs text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
          >
            <option value="">Todos</option>
            {actors.map((actor) => (
              <option key={actor.key} value={actor.key}>
                {actor.name}
                {actor.username ? ` (@${actor.username})` : ''}
                {' · '}
                {ROLE_LABELS[actor.role] || actor.role}
              </option>
            ))}
          </select>
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">
            Acción
          </label>
          <select
            value={action}
            onChange={(e) => setAction(e.target.value)}
            className="w-full px-3 py-2 bg-black border border-white/10 rounded text-xs text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
          >
            <option value="">Todas</option>
            {actions.map((item) => (
              <option key={item} value={item}>
                {actionLabel(item)}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[10px] text-zinc-500">
            Acciones operativas de usuarios
          </p>
        </div>
        <div className="flex-1 min-w-[160px]">
          <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">
            Sede
          </label>
          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="w-full px-3 py-2 bg-black border border-white/10 rounded text-xs text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
          >
            <option value="">Todas</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-[145px]">
          <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">
            Desde
          </label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full px-3 py-2 bg-black border border-white/10 rounded text-xs text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
          />
        </div>
        <div className="min-w-[145px]">
          <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">
            Hasta
          </label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full px-3 py-2 bg-black border border-white/10 rounded text-xs text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
          />
        </div>
        <button
          type="button"
          onClick={clearFilters}
          className="px-3 py-2 rounded border border-white/10 text-xs font-bold text-zinc-400 hover:text-white shrink-0"
        >
          Limpiar
        </button>
      </div>

      {error && (
        <div className="p-4 rounded border border-red-500/30 bg-red-500/10 text-red-300 text-sm font-semibold">
          {error}
        </div>
      )}

      <div className="rounded border border-white/10 bg-[var(--bg-card,#05101C)] overflow-x-auto">
        {loading ? (
          <div className="p-6 text-sm text-zinc-400">Cargando auditoría...</div>
        ) : logs.length === 0 ? (
          <div className="p-6 text-sm text-zinc-400">No hay eventos con esos filtros.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-black/40 text-zinc-400 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 font-bold">Fecha</th>
                <th className="px-4 py-3 font-bold">Persona</th>
                <th className="px-4 py-3 font-bold">Acción</th>
                <th className="px-4 py-3 font-bold">Entidad</th>
                <th className="px-4 py-3 font-bold">Sede</th>
                <th className="px-4 py-3 font-bold">Resultado</th>
                <th className="px-4 py-3 font-bold">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {logs.map((log) => (
                <tr key={log.id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3 text-zinc-300 whitespace-nowrap">
                    {new Date(log.createdAt).toLocaleString('es-EC')}
                  </td>
                  <td className="px-4 py-3 text-zinc-300">
                    <div className="font-bold text-white">
                      {log.actorName || ROLE_LABELS[log.actorRole] || log.actorRole}
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      {log.actorUsername ? `@${log.actorUsername}` : ROLE_LABELS[log.actorType] || log.actorType}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-white font-bold">{actionLabel(log.action, log.metadata)}</div>
                    <div className="text-[10px] font-mono text-zinc-500">{log.action}</div>
                  </td>
                  <td className="px-4 py-3 text-zinc-400">
                    {log.entityType || '—'}
                    {log.entityId && (
                      <span className="block text-[10px] font-mono text-zinc-500">
                        {log.entityId.slice(0, 8)}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-zinc-400">
                    {log.branchName || (log.branchId ? log.branchId.slice(0, 8) : '—')}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded border font-bold text-[10px] ${
                        log.result === 'OK'
                          ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
                          : log.result === 'DENIED'
                          ? 'text-amber-400 bg-amber-500/10 border-amber-500/30'
                          : 'text-red-400 bg-red-500/10 border-red-500/30'
                      }`}
                    >
                      {log.result}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-zinc-300 max-w-[360px]">
                    {detailLines(log).length > 0 ? (
                      <ul className="space-y-0.5">
                        {detailLines(log).map((line, index) => (
                          <li key={index} className="text-[11px] leading-snug">
                            {line}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-zinc-600">—</span>
                    )}
                    {log.metadata && (
                      <details className="mt-1">
                        <summary className="text-[10px] text-zinc-600 cursor-pointer">
                          Ver datos
                        </summary>
                        <pre className="mt-1 text-[10px] text-zinc-500 whitespace-pre-wrap break-all">
                          {JSON.stringify(log.metadata, null, 2)}
                        </pre>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
