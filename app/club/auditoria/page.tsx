'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { History, RefreshCw } from 'lucide-react'

interface AuditEntry {
  id: string
  actorType: string
  actorId: string | null
  actorRole: string
  branchId: string | null
  action: string
  entityType: string | null
  entityId: string | null
  result: string
  metadata: Record<string, unknown> | null
  createdAt: string
}

export default function AuditPage() {
  const [logs, setLogs] = useState<AuditEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function loadLogs() {
    try {
      setLoading(true)
      setError('')
      const res = await axios.get('/api/club/audit?limit=100')
      setLogs(res.data.logs || [])
    } catch (e: any) {
      setError(e.response?.data?.error || 'No se pudo cargar la auditoría')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadLogs()
  }, [])

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded bg-[var(--color-primary,#00F5D4)]/10 border border-[var(--color-primary,#00F5D4)]/30 text-[11px] font-black uppercase tracking-widest text-[var(--color-primary,#00F5D4)] mb-2">
            <History className="w-3.5 h-3.5" />
            Trazabilidad
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
            Auditoría administrativa
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Registro de accesos, cambios de configuración, planes, pagos, billetera y usuarios. Sin datos sensibles.
          </p>
        </div>
        <button
          type="button"
          onClick={loadLogs}
          disabled={loading}
          className="px-4 py-2 rounded border border-white/10 text-xs font-bold text-zinc-300 hover:text-white flex items-center gap-2 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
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
          <div className="p-6 text-sm text-zinc-400">Aún no hay eventos registrados.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-black/40 text-zinc-400 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 font-bold">Fecha</th>
                <th className="px-4 py-3 font-bold">Actor</th>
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
                    <div className="font-bold">{log.actorRole}</div>
                    <div className="text-[10px] text-zinc-500 font-mono">
                      {log.actorId ? log.actorId.slice(0, 8) : log.actorType}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-white font-bold whitespace-nowrap">{log.action}</td>
                  <td className="px-4 py-3 text-zinc-400">
                    {log.entityType || '—'}
                    {log.entityId && (
                      <span className="block text-[10px] font-mono text-zinc-500">
                        {log.entityId.slice(0, 8)}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-zinc-400 font-mono text-[10px]">
                    {log.branchId ? log.branchId.slice(0, 8) : '—'}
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
                  <td className="px-4 py-3 text-zinc-500 max-w-[240px] truncate">
                    {log.metadata ? JSON.stringify(log.metadata) : '—'}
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
