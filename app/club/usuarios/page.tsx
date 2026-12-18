'use client'

import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { Users, Plus, Save, X, ShieldCheck, Power, Wand2, UserCheck } from 'lucide-react'
import { generatePassword, generateUsername } from '@/lib/user-credentials'
import { ALL_PANEL_MODULES, PANEL_MODULES } from '@/lib/panel-modules'

interface BranchOption {
  id: string
  name: string
  code: string
  isMain: boolean
}

interface PanelUser {
  id: string
  name: string
  username: string | null
  password?: string | null
  staffRole?: string
  isActive: boolean
  branchIds: string[]
  modules: string[]
  createdAt: string
}

interface StaffOption {
  key: string
  name: string
  staffIds: string[]
  branchIds: string[]
  branches: string[]
  roles: string[]
  hasUser: boolean
}

function modulesOfUser(user: PanelUser): string[] {
  return user.modules && user.modules.length > 0 ? user.modules : [...ALL_PANEL_MODULES]
}

export default function UsersPage() {
  const [users, setUsers] = useState<PanelUser[]>([])
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(null)
  const [nameDropdownOpen, setNameDropdownOpen] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [branchIds, setBranchIds] = useState<string[]>([])
  const [modules, setModules] = useState<string[]>([...ALL_PANEL_MODULES])

  async function loadData() {
    try {
      setLoading(true)
      setError('')
      const res = await axios.get('/api/club/staff-users')
      setUsers(res.data.users || [])
      setBranches(res.data.branches || [])
      setStaffOptions(res.data.staffOptions || [])
    } catch (e: any) {
      setError(e.response?.data?.error || 'No se pudieron cargar los usuarios')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  const filteredStaffOptions = useMemo(() => {
    const query = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
    return staffOptions
      .filter((item) => !item.hasUser)
      .filter((item) => {
        if (!query) return true
        const candidate = item.name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
        return candidate.includes(query)
      })
      .slice(0, 8)
  }, [staffOptions, name])

  function resetForm() {
    setEditingId(null)
    setName('')
    setSelectedStaffId(null)
    setNameDropdownOpen(false)
    setUsername('')
    setPassword('')
    setBranchIds([])
    setModules([...ALL_PANEL_MODULES])
    setError('')
  }

  function startEdit(user: PanelUser) {
    setEditingId(user.id)
    setName(user.name)
    setSelectedStaffId(null)
    setNameDropdownOpen(false)
    setUsername(user.username || '')
    setPassword('')
    setBranchIds(user.branchIds || [])
    setModules(modulesOfUser(user))
    setMessage('')
    setError('')
  }

  function toggleBranch(id: string) {
    setBranchIds((prev) => (prev.includes(id) ? prev.filter((b) => b !== id) : [...prev, id]))
  }

  function toggleModule(key: string) {
    setModules((prev) => (prev.includes(key) ? prev.filter((m) => m !== key) : [...prev, key]))
  }

  function handleGenerateUsername() {
    setUsername(generateUsername(name))
  }

  function handleGeneratePassword() {
    setPassword(generatePassword(8))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setMessage('')
    if (branchIds.length === 0) {
      setError('Selecciona al menos una sede para el usuario')
      return
    }
    if (modules.length === 0) {
      setError('Selecciona al menos un módulo de acceso para el usuario')
      return
    }
    if (!username.trim()) {
      setError('El usuario es obligatorio')
      return
    }
    if (!editingId && !password.trim()) {
      setError('La contraseña es obligatoria')
      return
    }
    try {
      setSaving(true)
      if (editingId) {
        await axios.put('/api/club/staff-users', {
          id: editingId,
          name,
          username,
          ...(password.trim() ? { password } : {}),
          branchIds,
          modules,
        })
        setMessage('Usuario actualizado correctamente.')
      } else {
        await axios.post('/api/club/staff-users', {
          ...(selectedStaffId ? { staffId: selectedStaffId } : {}),
          name,
          username,
          password,
          branchIds,
          modules,
        })
        setMessage('Usuario creado correctamente.')
      }
      resetForm()
      await loadData()
    } catch (e: any) {
      setError(e.response?.data?.error || 'No se pudo guardar el usuario')
    } finally {
      setSaving(false)
    }
  }

  async function toggleUserModule(user: PanelUser, moduleKey: string) {
    const current = modulesOfUser(user)
    const next = current.includes(moduleKey)
      ? current.filter((key) => key !== moduleKey)
      : [...current, moduleKey]
    if (next.length === 0) {
      setError('El usuario debe tener al menos un módulo activo')
      return
    }
    try {
      setError('')
      setMessage('')
      await axios.put('/api/club/staff-users', { id: user.id, modules: next })
      setMessage(`Módulos de ${user.name} actualizados.`)
      await loadData()
    } catch (e: any) {
      setError(e.response?.data?.error || 'No se pudieron actualizar los módulos')
    }
  }

  async function toggleActive(user: PanelUser) {
    try {
      setError('')
      setMessage('')
      await axios.put('/api/club/staff-users', {
        id: user.id,
        isActive: !user.isActive,
      })
      setMessage(user.isActive ? 'Usuario desactivado.' : 'Usuario reactivado.')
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
          Usuarios
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Crea usuarios operativos desde el personal del gimnasio. Cada usuario ingresa con su usuario y contraseña en /login y solo opera las sedes asignadas.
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
            {editingId ? 'Editar usuario' : 'Nuevo usuario'}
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
          <div className="relative">
            <label className="flex items-center justify-between gap-2 text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1">
              <span>Nombre</span>
              {!editingId && (
                <span className="text-[10px] font-mono normal-case tracking-normal text-zinc-500">
                  {staffOptions.length} personas · todas las sedes
                </span>
              )}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setSelectedStaffId(null)
                if (!editingId) setNameDropdownOpen(true)
              }}
              onFocus={() => {
                if (!editingId) setNameDropdownOpen(true)
              }}
              onBlur={() => {
                setTimeout(() => setNameDropdownOpen(false), 120)
              }}
              placeholder="Escribe y elige del personal del gimnasio"
              autoComplete="off"
              className="w-full px-3 py-2 bg-black border border-white/10 rounded text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
            />
            {!editingId && nameDropdownOpen && (
              <div className="absolute z-30 mt-1 w-full max-h-64 overflow-y-auto rounded border border-white/15 bg-zinc-950 shadow-2xl">
                {filteredStaffOptions.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-zinc-500">
                    {staffOptions.some((s) => !s.hasUser)
                      ? 'Sin coincidencias. Puedes crear el nombre igualmente.'
                      : 'Todo el personal activo ya tiene usuario.'}
                  </div>
                ) : (
                  filteredStaffOptions.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault()
                        setName(item.name)
                        setSelectedStaffId(item.staffIds[0] || null)
                        if (item.branchIds.length > 0) setBranchIds(item.branchIds)
                        setNameDropdownOpen(false)
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-white/10 flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-bold text-white">{item.name}</span>
                      <span className="text-[10px] text-zinc-400 text-right">
                        {item.roles[0] || 'Personal'}
                        {item.branches.length > 0 ? ` · ${item.branches.join(', ')}` : ''}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
            {selectedStaffId && (
              <p className="mt-1 text-[11px] text-emerald-400 flex items-center gap-1">
                <UserCheck className="w-3 h-3" />
                Personal seleccionado
                {(() => {
                  const option = staffOptions.find((o) => o.staffIds.includes(selectedStaffId))
                  return option && option.branches.length > 0
                    ? ` (${option.branches.join(', ')})`
                    : ''
                })()}
              </p>
            )}
            {!editingId && !selectedStaffId && name.trim().length > 0 && (
              <p className="mt-1 text-[11px] text-zinc-500">
                Si no eliges a alguien de la lista, se crea un usuario nuevo con ese nombre.
              </p>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1">
              Usuario
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ej: atorres42"
                autoComplete="off"
                className="w-full px-3 py-2 bg-black border border-white/10 rounded text-sm text-white focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
              />
              <button
                type="button"
                onClick={handleGenerateUsername}
                title="Generar usuario automáticamente"
                className="px-3 py-2 rounded border border-white/10 text-[11px] font-bold text-zinc-300 hover:text-white hover:border-white/30 flex items-center gap-1.5 shrink-0"
              >
                <Wand2 className="w-3.5 h-3.5" />
                Generar
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1">
              Contraseña {editingId ? '(opcional)' : ''}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                required={!editingId}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={editingId ? 'Dejar vacío para mantener' : 'Genera o escribe una'}
                autoComplete="off"
                className="w-full px-3 py-2 bg-black border border-white/10 rounded text-sm text-white font-mono focus:outline-none focus:border-[var(--color-primary,#00F5D4)]"
              />
              <button
                type="button"
                onClick={handleGeneratePassword}
                title="Generar contraseña automáticamente"
                className="px-3 py-2 rounded border border-white/10 text-[11px] font-bold text-zinc-300 hover:text-white hover:border-white/30 flex items-center gap-1.5 shrink-0"
              >
                <Wand2 className="w-3.5 h-3.5" />
                Generar
              </button>
            </div>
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

        <div>
          <label className="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-2">
            Módulos con acceso
          </label>
          <div className="flex flex-wrap gap-2">
            {PANEL_MODULES.map((mod) => {
              const checked = modules.includes(mod.key)
              return (
                <button
                  key={mod.key}
                  type="button"
                  onClick={() => toggleModule(mod.key)}
                  className={`px-3 py-2 rounded border text-xs font-bold transition-all ${
                    checked
                      ? 'bg-[var(--color-primary,#00F5D4)]/15 border-[var(--color-primary,#00F5D4)] text-white'
                      : 'bg-black border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {mod.label}
                </button>
              )
            })}
          </div>
          <p className="mt-1.5 text-[11px] text-zinc-500">
            El usuario solo verá y podrá usar los módulos seleccionados.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 rounded text-black font-black text-xs uppercase tracking-wider flex items-center gap-2 transition-all disabled:opacity-50"
          style={{ backgroundColor: 'var(--color-primary, #00F5D4)' }}
        >
          <Save className="w-4 h-4" />
          {saving ? 'Guardando...' : editingId ? 'Guardar cambios' : 'Crear usuario'}
        </button>
      </form>

      <div className="rounded border border-white/10 bg-[var(--bg-card,#05101C)] overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <h2 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--color-primary,#00F5D4)]" />
            Usuarios del gimnasio
          </h2>
          <span className="text-xs text-zinc-400 font-mono">{users.length} usuarios</span>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-zinc-400">Cargando...</div>
        ) : users.length === 0 ? (
          <div className="p-6 text-sm text-zinc-400">
            Aún no hay usuarios. Crea el primero arriba.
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
                      Usuario
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 font-mono">
                    Usuario: <span className="text-white font-bold">@{user.username}</span>
                  </p>
                  <p className="text-xs text-zinc-300 font-mono">
                    Contraseña:{' '}
                    <span className="text-amber-300 font-bold">
                      {user.password || 'No disponible (editar y asignar nueva)'}
                    </span>
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Sedes:{' '}
                    {user.branchIds
                      .map((id) => branches.find((b) => b.id === id)?.name || id)
                      .join(', ') || 'Sin sedes'}
                  </p>
                  <div className="pt-1">
                    <span className="text-[10px] uppercase tracking-wider text-zinc-500 font-bold block mb-1">
                      Módulos (clic para activar/desactivar)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {PANEL_MODULES.map((mod) => {
                        const active = modulesOfUser(user).includes(mod.key)
                        return (
                          <button
                            key={mod.key}
                            type="button"
                            onClick={() => toggleUserModule(user, mod.key)}
                            title={active ? `Desactivar ${mod.label}` : `Activar ${mod.label}`}
                            className={`px-2.5 py-1 rounded-lg border text-[10px] font-bold transition-all ${
                              active
                                ? 'bg-[var(--color-primary,#00F5D4)]/15 border-[var(--color-primary,#00F5D4)] text-white'
                                : 'bg-black border-white/10 text-zinc-500 hover:text-zinc-300 hover:border-white/30'
                            }`}
                          >
                            {active ? '✓ ' : ''}{mod.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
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
