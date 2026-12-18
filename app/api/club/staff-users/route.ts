import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canManageStaff } from '@/lib/permissions'
import { hashPasswordSha256 } from '@/lib/password'
import { recordAudit } from '@/lib/audit'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function safeManager(user: any) {
  const assigned = (user.branchAssignments || []).map((item: any) => item.branchId).filter(Boolean)
  if (user.branchId && !assigned.includes(user.branchId)) assigned.push(user.branchId)
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    branchIds: assigned,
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

// GET /api/club/staff-users: lista usuarios Manager del gimnasio (Admin only)
export async function GET(req: Request) {
  try {
    const { tenantId, role } = await getTenantFromRequest(req)
    if (!canManageStaff(role)) {
      return NextResponse.json({ error: 'No autorizado: solo el administrador' }, { status: 403 })
    }

    const [users, branches] = await Promise.all([
      prisma.staff.findMany({
        where: { tenantId, role: 'MANAGER' },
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
    ])

    return NextResponse.json({
      users: users.map(safeManager),
      branches,
    })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// POST /api/club/staff-users: crea un Manager con una o varias sedes (Admin only)
export async function POST(req: Request) {
  try {
    const { tenantId, role, staffId } = await getTenantFromRequest(req)
    if (!canManageStaff(role)) {
      return NextResponse.json({ error: 'No autorizado: solo el administrador' }, { status: 403 })
    }

    const body = await req.json()
    const name = String(body?.name || '').trim()
    const email = String(body?.email || '').trim().toLowerCase()
    const password = String(body?.password || '')

    if (!name) {
      return NextResponse.json({ error: 'El nombre es obligatorio' }, { status: 400 })
    }
    if (!EMAIL_PATTERN.test(email)) {
      return NextResponse.json({ error: 'Email inválido' }, { status: 400 })
    }
    if (password.length < 6) {
      return NextResponse.json({ error: 'La contraseña debe tener al menos 6 caracteres' }, { status: 400 })
    }

    const branchIds = await resolveBranchIds(tenantId, body?.branchIds)
    if (!branchIds) {
      return NextResponse.json({ error: 'Selecciona al menos una sede activa válida' }, { status: 400 })
    }

    const ownerWithEmail = await prisma.tenant.findFirst({
      where: { ownerEmail: email },
      select: { id: true },
    })
    const staffWithEmail = await prisma.staff.findUnique({
      where: { email },
      select: { id: true },
    })
    if (ownerWithEmail || staffWithEmail) {
      return NextResponse.json({ error: 'Ese email ya está registrado' }, { status: 409 })
    }

    const manager = await prisma.$transaction(async (tx) => {
      const created = await tx.staff.create({
        data: {
          tenantId,
          branchId: null,
          name,
          email,
          passwordHash: hashPasswordSha256(password),
          role: 'MANAGER',
          isActive: true,
        },
      })
      await tx.staffBranch.createMany({
        data: branchIds.map((branchId) => ({ tenantId, staffId: created.id, branchId })),
        skipDuplicates: true,
      })
      return tx.staff.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          branchAssignments: {
            include: { branch: { select: { id: true, name: true, code: true } } },
          },
        },
      })
    })

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      action: 'STAFF_CREATE',
      entityType: 'Staff',
      entityId: manager.id,
      metadata: { name: manager.name, role: manager.role, branchIds },
    })

    return NextResponse.json({ success: true, user: safeManager(manager) })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// PUT /api/club/staff-users: actualiza Manager, sedes, contraseña o estado activo (Admin only)
export async function PUT(req: Request) {
  try {
    const { tenantId, role, staffId } = await getTenantFromRequest(req)
    if (!canManageStaff(role)) {
      return NextResponse.json({ error: 'No autorizado: solo el administrador' }, { status: 403 })
    }

    const body = await req.json()
    const id = String(body?.id || '').trim()
    if (!id) {
      return NextResponse.json({ error: 'ID requerido' }, { status: 400 })
    }

    const existing = await prisma.staff.findFirst({
      where: { id, tenantId, role: 'MANAGER' },
    })
    if (!existing) {
      return NextResponse.json({ error: 'Usuario Manager no encontrado' }, { status: 404 })
    }

    const data: any = {}
    if (body.name !== undefined) {
      const name = String(body.name || '').trim()
      if (!name) return NextResponse.json({ error: 'El nombre es obligatorio' }, { status: 400 })
      data.name = name
    }
    if (body.email !== undefined) {
      const email = String(body.email || '').trim().toLowerCase()
      if (!EMAIL_PATTERN.test(email)) {
        return NextResponse.json({ error: 'Email inválido' }, { status: 400 })
      }
      if (email !== existing.email) {
        const collision =
          (await prisma.tenant.findFirst({ where: { ownerEmail: email }, select: { id: true } })) ||
          (await prisma.staff.findUnique({ where: { email }, select: { id: true } }))
        if (collision) {
          return NextResponse.json({ error: 'Ese email ya está registrado' }, { status: 409 })
        }
      }
      data.email = email
    }
    if (body.password !== undefined && body.password !== null && String(body.password).length > 0) {
      const password = String(body.password)
      if (password.length < 6) {
        return NextResponse.json({ error: 'La contraseña debe tener al menos 6 caracteres' }, { status: 400 })
      }
      data.passwordHash = hashPasswordSha256(password)
    }
    if (body.isActive !== undefined) {
      data.isActive = Boolean(body.isActive)
    }

    let newBranchIds: string[] | null = null
    if (body.branchIds !== undefined) {
      newBranchIds = await resolveBranchIds(tenantId, body.branchIds)
      if (!newBranchIds) {
        return NextResponse.json({ error: 'Selecciona al menos una sede activa válida' }, { status: 400 })
      }
    }

    const manager = await prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0 || newBranchIds) {
        await tx.staff.updateMany({
          where: { id, tenantId, role: 'MANAGER' },
          data: { ...data, ...(newBranchIds ? { branchId: null } : {}) },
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
      actor: { type: 'OWNER', id: staffId ?? null, role },
      action: body.isActive === false ? 'STAFF_DEACTIVATE' : 'STAFF_UPDATE',
      entityType: 'Staff',
      entityId: manager.id,
      metadata: {
        name: manager.name,
        isActive: manager.isActive,
        ...(newBranchIds ? { branchIds: newBranchIds } : {}),
        passwordChanged: Boolean(data.passwordHash),
      },
    })

    return NextResponse.json({ success: true, user: safeManager(manager) })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
