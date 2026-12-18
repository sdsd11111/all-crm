import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { signTenantToken, TENANT_COOKIE_NAME } from '@/lib/auth'
import { hashPasswordSha256 } from '@/lib/password'
import { normalizeUsernameInput } from '@/lib/user-credentials'
import { parsePanelModules } from '@/lib/panel-modules'
import { recordAudit } from '@/lib/audit'

const DEFAULT_LEGACY_PASSWORD = 'Contraseña123.'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { username, email, password } = body

    if (!password) {
      return NextResponse.json(
        { success: false, error: 'Contraseña requerida' },
        { status: 400 }
      )
    }

    const inputIdentifier = (email || username || '').trim()

    // 1. Compatibilidad hacia atrás: Usuario Spartan 'Titanus Gym'
    if (inputIdentifier === 'Titanus Gym' || inputIdentifier.toLowerCase() === 'titanus gym') {
      const titanusTenant = await prisma.tenant.findUnique({
        where: { slug: 'titanus-gym' },
      })

      if (titanusTenant) {
        const inputHash = hashPasswordSha256(password)
        const isValid =
          (titanusTenant.ownerPasswordHash && titanusTenant.ownerPasswordHash === inputHash) ||
          password === DEFAULT_LEGACY_PASSWORD

        if (isValid) {
          if (!titanusTenant.isActive) {
            return NextResponse.json(
              { success: false, error: 'La cuenta del gimnasio se encuentra inactiva' },
              { status: 403 }
            )
          }
          const branches = await prisma.branch.findMany({
            where: { tenantId: titanusTenant.id, isActive: true },
            orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
            select: { id: true, name: true, code: true, isMain: true, address: true },
          })

          const mainBranch = branches.find((b) => b.isMain) || branches[0]
          const token = await signTenantToken(
            titanusTenant.id,
            titanusTenant.slug,
            'OWNER',
            mainBranch?.id
          )
          await recordAudit({
            tenantId: titanusTenant.id,
            actor: { type: 'OWNER', role: 'OWNER' },
            branchId: mainBranch?.id,
            action: 'AUTH_LOGIN',
            entityType: 'Tenant',
            entityId: titanusTenant.id,
            metadata: { role: 'OWNER' },
          })

          const response = NextResponse.json({
            success: true,
            tenantSlug: titanusTenant.slug,
            token,
            role: 'OWNER',
            branches,
          })

          response.cookies.set(TENANT_COOKIE_NAME, token, {
            httpOnly: true,
            path: '/',
            maxAge: 604800,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
          })

          return response
        }
      }
    }

    // 2. Login del administrador/dueño por ownerEmail o slug
    let ownerTenant = await prisma.tenant.findUnique({
      where: { ownerEmail: inputIdentifier },
    })

    if (!ownerTenant) {
      ownerTenant = await prisma.tenant.findUnique({
        where: { slug: inputIdentifier.toLowerCase() },
      })
    }

    if (ownerTenant) {
      const inputHash = hashPasswordSha256(password)
      const passwordMatches =
        ownerTenant.ownerPasswordHash === inputHash ||
        (!ownerTenant.ownerPasswordHash && password === DEFAULT_LEGACY_PASSWORD)

      if (!passwordMatches) {
        return NextResponse.json(
          { success: false, error: 'Credenciales Incorrectas' },
          { status: 401 }
        )
      }

      if (!ownerTenant.isActive) {
        return NextResponse.json(
          { success: false, error: 'La cuenta del gimnasio se encuentra inactiva' },
          { status: 403 }
        )
      }

      const branches = await prisma.branch.findMany({
        where: { tenantId: ownerTenant.id, isActive: true },
        orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, name: true, code: true, isMain: true, address: true },
      })

      const mainBranch = branches.find((b) => b.isMain) || branches[0]
      const token = await signTenantToken(ownerTenant.id, ownerTenant.slug, 'OWNER', mainBranch?.id)
      await recordAudit({
        tenantId: ownerTenant.id,
        actor: { type: 'OWNER', role: 'OWNER' },
        branchId: mainBranch?.id,
        action: 'AUTH_LOGIN',
        entityType: 'Tenant',
        entityId: ownerTenant.id,
        metadata: { role: 'OWNER' },
      })

      const response = NextResponse.json({
        success: true,
        tenantSlug: ownerTenant.slug,
        token,
        role: 'OWNER',
        branches,
      })

      response.cookies.set(TENANT_COOKIE_NAME, token, {
        httpOnly: true,
        path: '/',
        maxAge: 604800,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
      })

      return response
    }

    // 3. Login individual de usuario operativo (Staff con username habilitado)
    const loginUsername = normalizeUsernameInput(inputIdentifier)
    const staff = await prisma.staff.findFirst({
      where: { username: loginUsername },
      include: {
        branchAssignments: {
          include: { branch: true },
        },
      },
    })

    if (!staff || !staff.isActive || !staff.loginEnabled || !staff.username || !staff.passwordHash) {
      return NextResponse.json(
        { success: false, error: 'Credenciales Incorrectas' },
        { status: 401 }
      )
    }

    const staffPasswordHash = hashPasswordSha256(password)
    if (staff.passwordHash !== staffPasswordHash) {
      return NextResponse.json(
        { success: false, error: 'Credenciales Incorrectas' },
        { status: 401 }
      )
    }

    const staffTenant = await prisma.tenant.findUnique({
      where: { id: staff.tenantId },
      select: { id: true, name: true, slug: true, isActive: true },
    })
    if (!staffTenant || !staffTenant.isActive) {
      return NextResponse.json(
        { success: false, error: 'La cuenta del gimnasio se encuentra inactiva' },
        { status: 403 }
      )
    }

    const assignedBranchIds = new Set<string>()
    for (const assignment of staff.branchAssignments) {
      if (
        assignment.branch &&
        assignment.branch.isActive &&
        assignment.branch.tenantId === staffTenant.id
      ) {
        assignedBranchIds.add(assignment.branchId)
      }
    }
    if (assignedBranchIds.size === 0 && staff.branchId) {
      assignedBranchIds.add(staff.branchId)
    }

    const branches = assignedBranchIds.size > 0
      ? await prisma.branch.findMany({
          where: {
            tenantId: staffTenant.id,
            isActive: true,
            id: { in: Array.from(assignedBranchIds) },
          },
          orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
          select: { id: true, name: true, code: true, isMain: true, address: true },
        })
      : []

    if (branches.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Usuario sin sedes activas asignadas. Contacta al administrador.' },
        { status: 403 }
      )
    }

    const firstBranch = branches.find((b) => b.isMain) || branches[0]
    const panelModules = parsePanelModules(staff.panelModules)
    const token = await signTenantToken(
      staffTenant.id,
      staffTenant.slug,
      'MANAGER',
      firstBranch.id,
      staff.id,
      panelModules
    )
    await recordAudit({
      tenantId: staffTenant.id,
      actor: { type: 'MANAGER', id: staff.id, role: 'MANAGER' },
      branchId: firstBranch.id,
      action: 'AUTH_LOGIN',
      entityType: 'Staff',
      entityId: staff.id,
      metadata: { role: 'MANAGER' },
    })

    const response = NextResponse.json({
      success: true,
      tenantSlug: staffTenant.slug,
      token,
      role: 'MANAGER',
      staffName: staff.name,
      modules: panelModules,
      branches,
    })

    response.cookies.set(TENANT_COOKIE_NAME, token, {
      httpOnly: true,
      path: '/',
      maxAge: 604800,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    })

    return response
  } catch (error) {
    console.error('Error en /api/auth/login:', error)
    return NextResponse.json(
      { success: false, error: 'Error interno del servidor' },
      { status: 500 }
    )
  }
}
