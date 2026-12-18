import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canManageStaff } from '@/lib/permissions'
import { hashPasswordSha256 } from '@/lib/password'
import { isValidUsername, normalizeUsernameInput } from '@/lib/user-credentials'
import { groupStaffOptions } from '@/lib/staff-grouping'
import {
  ALL_PANEL_MODULES,
  normalizePanelModules,
  parsePanelModules,
  serializePanelModules,
} from '@/lib/panel-modules'
import { recordAudit } from '@/lib/audit'

function safeUser(user: any) {
  const assigned = (user.branchAssignments || []).map((item: any) => item.branchId).filter(Boolean)
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    password: user.panelPassword || null,
    staffRole: user.role,
    isActive: Boolean(user.isActive && user.loginEnabled),
    branchIds: assigned,
    modules: parsePanelModules(user.panelModules),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}

async function resolveBranchIds(tenantId: string, raw: unknown): Promise<string[] | null> {
  if (!Array.isArray(raw)) return null
  const requested = Array.from(new Set(raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())))
  if (requested.length === 0) return null
  const branches = await prisma.branch.findMany({
    where: { tenantId, isActive: true, id: { in: requested } },
    select: { id: true },
  })
  if (branches.length !== requested.length) return null
  return branches.map((b) => b.id)
}

async function usernameTaken(username: string, excludeStaffId?: string): Promise<boolean> {
  const existingStaff = await prisma.staff.findFirst({
    where: { username },
    select: { id: true },
  })
  if (existingStaff && existingStaff.id !== excludeStaffId) return true
  const existingOwner = await prisma.tenant.findFirst({
    where: { OR: [{ ownerEmail: username }, { slug: username }] },
    select: { id: true },
  })
  return Boolean(existingOwner)
}

// GET /api/club/staff-users: usuarios del panel + personal del gimnasio para autocompletar (Admin only)
export async function GET(req: Request) {
  try {
    const { tenantId, role } = await getTenantFromRequest(req)
    if (!canManageStaff(role)) {
      return NextResponse.json({ error: 'No autorizado: solo el administrador' }, { status: 403 })
    }

    const [users, branches, staff] = await Promise.all([
      prisma.staff.findMany({
        where: { tenantId, username: { not: null } },
        include: {
          branchAssignments: {
            include: { branch: { select: { id: true, name: true, code: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.branch.findMany({
        where: { tenantId, isActive: true },
        orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, name: true, code: true, isMain: true },
      }),
      prisma.staff.findMany({
        where: { tenantId, isActive: true },
        select: {
          id: true,
          name: true,
          role: true,
          username: true,
          branchId: true,
          branch: { select: { name: true } },
        },
        orderBy: { name: 'asc' },
      }),
    ])

    const staffOptions = groupStaffOptions(
      staff.map((item) => ({
        id: item.id,
        name: item.name,
        role: item.role,
        username: item.username,
        branchId: item.branchId,
        branchName: item.branch?.name || null,
      }))
    )

    return NextResponse.json({
      users: users.map(safeUser),
      branches,
      staffOptions,
    })
  } catch (error: any) {
    if (error?.code === 'P2021' || error?.code === 'P2022') {
      return NextResponse.json(
        { error: 'Falta aplicar la migración local de roles/usuarios (npm run roles:migrate).' },
        { status: 409 }
      )
    }
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// POST /api/club/staff-users: da acceso al panel a un miembro del personal o crea uno nuevo (Admin only)
export async function POST(req: Request) {
  try {
    const { tenantId, role, staffId: actorStaffId } = await getTenantFromRequest(req)
    if (!canManageStaff(role)) {
      return NextResponse.json({ error: 'No autorizado: solo el administrador' }, { status: 403 })
    }

    const body = await req.json()
    const staffId = String(body?.staffId || '').trim()
    const name = String(body?.name || '').trim()
    const username = normalizeUsernameInput(String(body?.username || ''))
    const password = String(body?.password || '')

    if (!name) {
      return NextResponse.json({ error: 'El nombre es obligatorio' }, { status: 400 })
    }
    if (!isValidUsername(username)) {
      return NextResponse.json(
        { error: 'Usuario inválido: usa 3-30 caracteres en minúscula (letras, números, punto, guion o guion bajo)' },
        { status: 400 }
      )
    }
    if (password.length < 6) {
      return NextResponse.json({ error: 'La contraseña debe tener al menos 6 caracteres' }, { status: 400 })
    }

    const branchIds = await resolveBranchIds(tenantId, body?.branchIds)
    if (!branchIds) {
      return NextResponse.json({ error: 'Selecciona al menos una sede activa válida' }, { status: 400 })
    }
    const modules =
      body?.modules === undefined ? [...ALL_PANEL_MODULES] : normalizePanelModules(body.modules)
    if (!modules) {
      return NextResponse.json({ error: 'Selecciona al menos un módulo de acceso' }, { status: 400 })
    }
    if (await usernameTaken(username)) {
      return NextResponse.json({ error: 'Ese usuario ya está en uso' }, { status: 409 })
    }

    let targetStaff: any = null
    if (staffId) {
      targetStaff = await prisma.staff.findFirst({ where: { id: staffId, tenantId } })
      if (!targetStaff) {
        return NextResponse.json({ error: 'Personal no encontrado' }, { status: 404 })
      }
      if (!targetStaff.isActive) {
        return NextResponse.json({ error: 'Ese miembro del personal está inactivo' }, { status: 400 })
      }
      if (targetStaff.username) {
        return NextResponse.json({ error: 'Ese miembro del personal ya tiene usuario' }, { status: 409 })
      }
    } else {
      const existingByName = await prisma.staff.findFirst({
        where: { tenantId, name, isActive: true },
        orderBy: { createdAt: 'asc' },
      })
      if (existingByName) {
        if (existingByName.username) {
          return NextResponse.json({ error: 'Ese miembro del personal ya tiene usuario' }, { status: 409 })
        }
        targetStaff = existingByName
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      let user
      if (targetStaff) {
        await tx.staff.updateMany({
          where: { id: targetStaff.id, tenantId },
          data: {
            name,
            username,
            passwordHash: hashPasswordSha256(password),
            panelPassword: password,
            loginEnabled: true,
            panelModules: serializePanelModules(modules),
          },
        })
        user = await tx.staff.findUniqueOrThrow({ where: { id: targetStaff.id } })
      } else {
        user = await tx.staff.create({
          data: {
            tenantId,
            branchId: null,
            name,
            username,
            passwordHash: hashPasswordSha256(password),
            panelPassword: password,
            loginEnabled: true,
            panelModules: serializePanelModules(modules),
            role: 'MANAGER',
            isActive: true,
          },
        })
      }
      await tx.staffBranch.deleteMany({ where: { staffId: user.id, tenantId } })
      await tx.staffBranch.createMany({
        data: branchIds.map((branchId) => ({ tenantId, staffId: user.id, branchId })),
        skipDuplicates: true,
      })
      return tx.staff.findUniqueOrThrow({
        where: { id: user.id },
        include: {
          branchAssignments: {
            include: { branch: { select: { id: true, name: true, code: true } } },
          },
        },
      })
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: actorStaffId ?? null, role },
      action: 'STAFF_CREATE',
      entityType: 'Staff',
      entityId: result.id,
      metadata: {
        name: result.name,
        linkedExistingStaff: Boolean(targetStaff),
        branchIds,
        modules,
      },
    })

    return NextResponse.json({ success: true, user: safeUser(result) })
  } catch (error: any) {
    if (error?.code === 'P2021' || error?.code === 'P2022') {
      return NextResponse.json(
        { error: 'Falta aplicar la migración local de roles/usuarios (npm run roles:migrate).' },
        { status: 409 }
      )
    }
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// PUT /api/club/staff-users: actualiza nombre, usuario, contraseña, sedes o acceso (Admin only)
export async function PUT(req: Request) {
  try {
    const { tenantId, role, staffId: actorStaffId } = await getTenantFromRequest(req)
    if (!canManageStaff(role)) {
      return NextResponse.json({ error: 'No autorizado: solo el administrador' }, { status: 403 })
    }

    const body = await req.json()
    const id = String(body?.id || '').trim()
    if (!id) {
      return NextResponse.json({ error: 'ID requerido' }, { status: 400 })
    }

    const existing = await prisma.staff.findFirst({
      where: { id, tenantId, username: { not: null } },
    })
    if (!existing) {
      return NextResponse.json({ error: 'Usuario no encontrado' }, { status: 404 })
    }

    const data: any = {}
    if (body.name !== undefined) {
      const name = String(body.name || '').trim()
      if (!name) return NextResponse.json({ error: 'El nombre es obligatorio' }, { status: 400 })
      data.name = name
    }
    if (body.username !== undefined) {
      const username = normalizeUsernameInput(String(body.username || ''))
      if (!isValidUsername(username)) {
        return NextResponse.json(
          { error: 'Usuario inválido: usa 3-30 caracteres en minúscula (letras, números, punto, guion o guion bajo)' },
          { status: 400 }
        )
      }
      if (username !== existing.username && (await usernameTaken(username, existing.id))) {
        return NextResponse.json({ error: 'Ese usuario ya está en uso' }, { status: 409 })
      }
      data.username = username
    }
    if (body.password !== undefined && body.password !== null && String(body.password).length > 0) {
      const password = String(body.password)
      if (password.length < 6) {
        return NextResponse.json({ error: 'La contraseña debe tener al menos 6 caracteres' }, { status: 400 })
      }
      data.passwordHash = hashPasswordSha256(password)
      data.panelPassword = password
    }
    if (body.isActive !== undefined) {
      data.loginEnabled = Boolean(body.isActive)
    }

    let newModules: ReturnType<typeof normalizePanelModules> = null
    if (body.modules !== undefined) {
      newModules = normalizePanelModules(body.modules)
      if (!newModules) {
        return NextResponse.json({ error: 'Selecciona al menos un módulo de acceso' }, { status: 400 })
      }
      data.panelModules = serializePanelModules(newModules)
    }

    let newBranchIds: string[] | null = null
    if (body.branchIds !== undefined) {
      newBranchIds = await resolveBranchIds(tenantId, body.branchIds)
      if (!newBranchIds) {
        return NextResponse.json({ error: 'Selecciona al menos una sede activa válida' }, { status: 400 })
      }
    }

    const manager = await prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) {
        await tx.staff.updateMany({
          where: { id, tenantId },
          data,
        })
      }
      if (newBranchIds) {
        await tx.staffBranch.deleteMany({ where: { staffId: id, tenantId } })
        await tx.staffBranch.createMany({
          data: newBranchIds.map((branchId) => ({ tenantId, staffId: id, branchId })),
          skipDuplicates: true,
        })
      }
      return tx.staff.findFirstOrThrow({
        where: { id, tenantId },
        include: {
          branchAssignments: {
            include: { branch: { select: { id: true, name: true, code: true } } },
          },
        },
      })
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: actorStaffId ?? null, role },
      action: body.isActive === false ? 'STAFF_DEACTIVATE' : 'STAFF_UPDATE',
      entityType: 'Staff',
      entityId: manager.id,
      metadata: {
        name: manager.name,
        isActive: manager.isActive && manager.loginEnabled,
        ...(newBranchIds ? { branchIds: newBranchIds } : {}),
        ...(newModules ? { modules: newModules } : {}),
        passwordChanged: Boolean(data.passwordHash),
      },
    })

    return NextResponse.json({ success: true, user: safeUser(manager) })
  } catch (error: any) {
    if (error?.code === 'P2021' || error?.code === 'P2022') {
      return NextResponse.json(
        { error: 'Falta aplicar la migración local de roles/usuarios (npm run roles:migrate).' },
        { status: 409 }
      )
    }
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
