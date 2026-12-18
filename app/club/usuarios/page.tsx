'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Users, Plus, Save, X, ShieldCheck, Power } from 'lucide-react'

interface BranchOption {
  id: string
  name: string
  code: string
  isMain: boolean
}

interface ManagerUser {
  id: string
  name: string
  email: string | null
  role: string
  isActive: boolean
  branchIds: string[]
  createdAt: string
}

export default function ManagersPage() {
  const [users, setUsers] = useState<ManagerUser[]>([])
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [branchIds, setBranchIds] = useState<string[]>([])

  async function loadData() {
    try {
      setLoading(true)
      const res = await axios.get('/api/club/staff-users')
      setUsers(res.data.users || [])
      setBranches(res.data.branches || [])
    } catch (e: any) {
      setError(e.response?.data?.error || 'No se pudieron cargar los usuarios')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  function resetForm() {
    setEditingId(null)
    setName('')
    setEmail('')
    setPassword('')
    setBranchIds([])
    setError('')
  }

  function startEdit(user: ManagerUser) {
    setEditingId(user.id)
    setName(user.name)
    setEmail(user.email || '')
    setPassword('')
    setBranchIds(user.branchIds || [])
    setMessage('')
    setError('')
  }

  function toggleBranch(id: string) {
    setBranchIds((prev) => (prev.includes(id) ? prev.filter((b) => b !== id) : [...prev, id]))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setMessage('')
    if (branchIds.length === 0) {
      setError('Selecciona al menos una sede para el Manager')
      return
    }
    try {
      setSaving(true)
      if (editingId) {
        await axios.put('/api/club/staff-users', {
          id: editingId,
          name,
          email,
          ...(password.trim() ? { password } : {}),
          branchIds,
        })
        setMessage('Manager actualizado correctamente.')
      } else {
        await axios.post('/api/club/staff-users', {
          name,
          email,
          password,
          branchIds,
        })
        setMessage('Manager creado correctamente.')
      }
      resetForm()
      await loadData()
    } catch (e: any) {
      setError(e.response?.data?.error || 'No se pudo guardar el Manager')
    } finally {
      setSaving(false)
    }
  }

  async function toggleActive(user: ManagerUser) {
    try {
      setError('')
      setMessage('')
      await axios.put('/api/club/staff-users', {
        id: user.id,
        isActive: !user.isActive,
      })
      setMessage(user.isActive ? 'Manager desactivado.' : 'Manager reactivado.')
      await loadData()
    } catch (e: any) {
      setError(e.response?.data?.error || 'No se pudo cambiar el estado')
    }
  }

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-8">
      <div className="border-b border-white/10 pb-6">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded bg-[var(--color-primary,#00F5D4)]/10 border border-[var(--color-primary,#00F5D4)]/30 text-[11px] font-black uppercase tracking-widest text-[var(--color-primary,#00F5D4)] mb-2">
          <Users className="w-3.5 h-3.5" />
          Administración
        </div>
        <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
          Usuarios & Managers
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Crea usuarios individuales con acceso operativo. Cada Manager solo puede operar las sedes que le asignes.
        </p>
      </div>

      {message && (
        <div className="p-4 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-sm font-semibold">
          {message}
        </div>
      )}
      {error && (
        <div className="p-4 rounded border border-red-500/30 bg-red-500/10 text-red-300 text-sm font-semibold">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="rounded border border-white/10 bg-[var(--bg-card,#05101C)] p-6 space-y-5"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
            {editingId ? <Save className="w-4 h-4 text-[var(--color-primary,#00F5D4)]" /> : <Plus className="w-4 h-4 text-[var(--color-primary,#00F5D4)]" />}
            {editingId ? 'Editar Manager' : 'Nuevo Manager'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" /> Cancelar edición
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1">
              Nombre
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej: Ana Torres"
              className="w-full px-3 py-2 bg-black border border-white/10 rounded text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1">
              Email (usuario de ingreso)
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="manager@sede.com"
              autoComplete="off"
              className="w-full px-3 py-2 bg-black border border-white/10 rounded text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1">
              Contraseña {editingId ? '(opcional)' : ''}
            </label>
            <input
              type="password"
              required={!editingId}
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={editingId ? 'Dejar vacío para mantener' : 'Mínimo 6 caracteres'}
              autoComplete="new-password"
              className="w-full px-3 py-2 bg-black border border-white/10 rounded text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-2">
            Sedes asignadas
          </label>
          <div className="flex flex-wrap gap-2">
            {branches.map((branch) => {
              const checked = branchIds.includes(branch.id)
              return (
                <button
                  key={branch.id}
                  type="button"
                  onClick={() => toggleBranch(branch.id)}
                  className={`px-3 py-2 rounded border text-xs font-bold transition-all ${
                    checked
                      ? 'bg-[var(--color-primary,#00F5D4)]/15 border-[var(--color-primary,#00F5D4)] text-white'
                      : 'bg-black border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {branch.name}
                  {branch.isMain ? ' (Matriz)' : ''}
                </button>
              )
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 rounded text-black font-black text-xs uppercase tracking-wider flex items-center gap-2 transition-all disabled:opacity-50"
          style={{ backgroundColor: 'var(--color-primary, #00F5D4)' }}
        >
          <Save className="w-4 h-4" />
          {saving ? 'Guardando...' : editingId ? 'Guardar cambios' : 'Crear Manager'}
        </button>
      </form>

      <div className="rounded border border-white/10 bg-[var(--bg-card,#05101C)] overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <h2 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--color-primary,#00F5D4)]" />
            Managers del gimnasio
          </h2>
          <span className="text-xs text-zinc-400 font-mono">{users.length} usuarios</span>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-zinc-400">Cargando...</div>
        ) : users.length === 0 ? (
          <div className="p-6 text-sm text-zinc-400">
            Aún no hay usuarios Manager. Crea el primero arriba.
          </div>
        ) : (
          <div className="divide-y divide-white/5">
            {users.map((user) => (
              <div key={user.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-white text-sm">{user.name}</span>
                    <span
                      className={`text-[10px] font-black uppercase px-2 py-0.5 rounded border ${
                        user.isActive
                          ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
                          : 'text-red-400 bg-red-500/10 border-red-500/30'
                      }`}
                    >
                      {user.isActive ? 'Activo' : 'Inactivo'}
                    </span>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded border border-white/10 text-zinc-400">
                      Manager
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400">{user.email}</p>
                  <p className="text-[11px] text-zinc-500">
                    Sedes:{' '}
                    {user.branchIds
                      .map((id) => branches.find((b) => b.id === id)?.name || id)
                      .join(', ') || 'Sin sedes'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => startEdit(user)}
                    className="px-3 py-2 rounded border border-white/10 text-xs font-bold text-zinc-300 hover:text-white hover:border-white/30"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleActive(user)}
                    className={`px-3 py-2 rounded border text-xs font-bold flex items-center gap-1.5 ${
                      user.isActive
                        ? 'border-red-500/30 text-red-300 hover:bg-red-500/10'
                        : 'border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    {user.isActive ? 'Desactivar' : 'Reactivar'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
