import { prisma } from '@/lib/prisma'
import { verifyTenantToken, TENANT_COOKIE_NAME, TenantJWTPayload } from '@/lib/auth'
import { normalizeGymRole } from '@/lib/permissions'
import { ALL_PANEL_MODULES, parsePanelModules, type PanelModuleKey } from '@/lib/panel-modules'

export class AuthError extends Error {
  status: number
  constructor(message: string = 'No autorizado: sesión no válida o ausente', status: number = 401) {
    super(message)
    this.status = status
    this.name = 'AuthError'
  }
}

export type TenantRequestContext = TenantJWTPayload & {
  role: string
  branchId?: string
  staffId?: string
  tenant?: any
  allowedBranchIds: string[]
  panelModules: PanelModuleKey[]
  userName?: string | null
  isAdmin: boolean
}

function extractCookie(req: Request, name: string): string | null {
  if ('cookies' in req && typeof (req as any).cookies?.get === 'function') {
    const cookie = (req as any).cookies.get(name)
    if (cookie?.value) return cookie.value
  }

  const cookieHeader = req.headers.get('cookie')
  if (!cookieHeader) return null

  const match = cookieHeader
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`))

  if (match) {
    return decodeURIComponent(match.substring(name.length + 1))
  }

  return null
}

const TENANT_SELECT = {
  id: true,
  name: true,
  slug: true,
  evolutionInstanceName: true,
  evolutionApiUrl: true,
  evolutionApiKey: true,
  whatsappPhone: true,
  isActive: true,
} as const

async function buildTenantContext(payload: TenantJWTPayload): Promise<TenantRequestContext> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: payload.tenantId },
    select: TENANT_SELECT,
  })
  if (!tenant || !tenant.isActive) {
    throw new AuthError('Empresa no autorizada o inactiva', 401)
  }

  let role = normalizeGymRole(payload.role)
  let allowedBranchIds: string[] = []
  let panelModules: PanelModuleKey[] = [...ALL_PANEL_MODULES]
  let userName: string | null = null

  if (payload.staffId) {
    // Los usuarios Staff se revalidan en cada peticion: activos, acceso habilitado y sedes vigentes.
    const staff = await prisma.staff.findFirst({
      where: { id: payload.staffId, tenantId: tenant.id },
      include: {
        branchAssignments: {
          include: { branch: { select: { id: true, isActive: true, tenantId: true } } },
        },
      },
    })
    if (!staff || !staff.isActive || !staff.loginEnabled || !staff.username) {
      throw new AuthError('Usuario inactivo o no autorizado', 401)
    }
    // Cualquier miembro del personal con usuario habilitado opera como Manager (sedes asignadas).
    role = 'MANAGER'
    panelModules = parsePanelModules(staff.panelModules)
    userName = staff.name

    const assigned = new Set<string>()
    for (const item of staff.branchAssignments) {
      if (item.branch?.isActive && item.branch.tenantId === tenant.id) {
        assigned.add(item.branchId)
      }
    }
    if (assigned.size === 0 && staff.branchId) {
      assigned.add(staff.branchId)
    }
    const activeBranches = await prisma.branch.findMany({
      where: {
        tenantId: tenant.id,
        isActive: true,
        ...(assigned.size > 0 ? { id: { in: Array.from(assigned) } } : { id: '__none__' }),
      },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
      select: { id: true },
    })
    allowedBranchIds = activeBranches.map((branch) => branch.id)
    if (allowedBranchIds.length === 0) {
      throw new AuthError('Usuario sin sedes activas asignadas', 403)
    }
  } else if (!role) {
    throw new AuthError('Rol sin acceso al panel', 403)
  }

  if (role === 'OWNER') {
    const branches = await prisma.branch.findMany({
      where: { tenantId: tenant.id, isActive: true },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
      select: { id: true },
    })
    allowedBranchIds = branches.map((branch) => branch.id)
  }

  let branchId = payload.branchId
  if (branchId && !allowedBranchIds.includes(branchId)) {
    branchId = undefined
  }
  if (branchId) {
    const exists = await prisma.branch.findFirst({
      where: { id: branchId, tenantId: tenant.id, isActive: true },
      select: { id: true },
    })
    if (!exists) branchId = undefined
  }
  if (!branchId) {
    if (role === 'OWNER') {
      const fallback = await prisma.branch.findFirst({
        where: { tenantId: tenant.id, isActive: true },
        orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
        select: { id: true },
      })
      branchId = fallback?.id
    } else {
      branchId = allowedBranchIds[0]
    }
  }

  return {
    tenantId: payload.tenantId,
    tenantSlug: payload.tenantSlug,
    role,
    branchId,
    staffId: payload.staffId,
    tenant,
    allowedBranchIds,
    panelModules,
    userName,
    isAdmin: role === 'OWNER',
  }
}

async function legacyTitanusContext(): Promise<TenantRequestContext> {
  const titanus = await prisma.tenant.findUnique({
    where: { slug: 'titanus-gym' },
    select: TENANT_SELECT,
  })
  if (!titanus || !titanus.isActive) {
    throw new AuthError('No autorizado: sesión no válida o ausente', 401)
  }
  const branches = await prisma.branch.findMany({
    where: { tenantId: titanus.id, isActive: true },
    orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
    select: { id: true },
  })
  const allowedBranchIds = branches.map((branch) => branch.id)
  return {
    tenantId: titanus.id,
    tenantSlug: titanus.slug,
    role: 'OWNER',
    branchId: allowedBranchIds[0],
    tenant: titanus,
    allowedBranchIds,
    panelModules: [...ALL_PANEL_MODULES],
    userName: null,
    isAdmin: true,
  }
}

/**
 * Extrae y valida el contexto del tenant desde la cookie `gym_session`,
 * Bearer token o cookie legada `titanus_session`.
 * Para usuarios Staff revalida en base el estado activo, el rol y las sedes asignadas.
 */
export async function getTenantFromRequest(req: Request): Promise<TenantRequestContext> {
  const gymSessionToken = extractCookie(req, TENANT_COOKIE_NAME)
  if (gymSessionToken) {
    try {
      const payload = await verifyTenantToken(gymSessionToken)
      return await buildTenantContext(payload)
    } catch (error) {
      if (error instanceof AuthError) throw error
    }
  }

  const authHeader = req.headers.get('authorization')
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.substring(7).trim()
    try {
      const payload = await verifyTenantToken(bearerToken)
      return await buildTenantContext(payload)
    } catch (error) {
      if (error instanceof AuthError) throw error
    }
  }

  const legacySession = extractCookie(req, 'titanus_session')
  if (legacySession) {
    try {
      const decoded = Buffer.from(legacySession, 'base64').toString('utf-8')
      const [user, , secret] = decoded.split(':')
      const serverSecret = process.env.DASHBOARD_SECRET
      if (serverSecret && user === 'Titanus Gym' && secret === serverSecret) {
        return await legacyTitanusContext()
      }
    } catch {
      // Legacy decode failed
    }
  }

  throw new AuthError('No autorizado: sesión no válida o ausente', 401)
}
