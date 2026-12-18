import React from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { verifyTenantToken, TENANT_COOKIE_NAME } from '@/lib/auth'
import { normalizeGymRole } from '@/lib/permissions'
import { ALL_PANEL_MODULES, parsePanelModules, type PanelModuleKey } from '@/lib/panel-modules'
import { ThemeProvider } from '@/components/ThemeProvider'
import TopHeaderSwitcher from '@/components/TopHeaderSwitcher'
import ClubSidebar from '@/components/ClubSidebar'
import ClubModuleGuard from '@/components/ClubModuleGuard'

export default async function ClubLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const cookieStore = await cookies()
  const gymSession = cookieStore.get(TENANT_COOKIE_NAME)?.value

  // Default Fallbacks oficiales: ALL-CRM Tactical Cyan
  let primaryColor = '#00F5D4'
  let secondaryColor = '#00E5FF'
  let logoUrl: string | null = '/branding/logo_negative.png'
  let tenantName = 'ALL-CRM'
  let tenantSlug = 'default'
  let branchId: string | undefined = undefined
  let branchName: string | undefined = undefined
  let moduleFidelizacion = true
  let moduleMensajeria = true
  let role: string = 'OWNER'
  let staffName: string | null = null
  let panelModules: PanelModuleKey[] = [...ALL_PANEL_MODULES]

  if (gymSession) {
    try {
      const payload = await verifyTenantToken(gymSession)
      const { tenantId, branchId: tokenBranchId, staffId } = payload

      const tenant = await prisma.tenant.findUnique({
        where: { id: tenantId },
        select: {
          name: true,
          slug: true,
          primaryColor: true,
          secondaryColor: true,
          logoUrl: true,
          moduleFidelizacion: true,
          moduleMensajeria: true,
          isActive: true,
        },
      })

      if (!tenant || !tenant.isActive) {
        redirect('/login')
      }

      tenantName = tenant.name
      tenantSlug = tenant.slug
      moduleFidelizacion = tenant.moduleFidelizacion
      moduleMensajeria = tenant.moduleMensajeria
      if (tenant.logoUrl) {
        logoUrl = tenant.logoUrl
        primaryColor = tenant.primaryColor || '#ffe202'
        secondaryColor = tenant.secondaryColor || '#000000'
      } else {
        logoUrl = '/branding/logo_negative.png'
        primaryColor = tenant.primaryColor || '#00F5D4'
        secondaryColor = tenant.secondaryColor || '#00E5FF'
      }

      const activeBranches = await prisma.branch.findMany({
        where: { tenantId, isActive: true },
        orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, name: true },
      })

      let allowedBranchIds = activeBranches.map((branch) => branch.id)

      if (staffId) {
        const staff = await prisma.staff.findFirst({
          where: { id: staffId, tenantId },
          include: {
            branchAssignments: {
              include: { branch: { select: { id: true, isActive: true, tenantId: true } } },
            },
          },
        })
        if (!staff || !staff.isActive || !staff.loginEnabled || !staff.username) redirect('/login')
        role = 'MANAGER'
        staffName = staff.name
        panelModules = parsePanelModules(staff.panelModules)

        const assigned = new Set<string>()
        for (const item of staff.branchAssignments) {
          if (item.branch?.isActive && item.branch.tenantId === tenantId) {
            assigned.add(item.branchId)
          }
        }
        if (assigned.size === 0 && staff.branchId) {
          assigned.add(staff.branchId)
        }
        allowedBranchIds = activeBranches
          .filter((branch) => assigned.has(branch.id))
          .map((branch) => branch.id)
        if (allowedBranchIds.length === 0) redirect('/login')
      } else {
        const normalizedRole = normalizeGymRole(payload.role)
        if (!normalizedRole) redirect('/login')
        role = normalizedRole
      }

      const resolvedBranchId =
        tokenBranchId && allowedBranchIds.includes(tokenBranchId)
          ? tokenBranchId
          : (role === 'MANAGER' ? allowedBranchIds[0] : activeBranches[0]?.id)

      if (resolvedBranchId) {
        const branch = activeBranches.find((b) => b.id === resolvedBranchId)
        if (branch) {
          branchId = branch.id
          branchName = branch.name
        }
      }
    } catch (error: any) {
      if (typeof error?.digest === 'string' && error.digest.startsWith('NEXT_REDIRECT')) {
        throw error
      }
    }
  } else {
    // Fallback por compatibilidad a Titanus Gym (si se ingresa por sesión legacy)
    const titanus = await prisma.tenant.findUnique({
      where: { slug: 'titanus-gym' },
      select: {
        id: true,
        name: true,
        slug: true,
        primaryColor: true,
        secondaryColor: true,
        logoUrl: true,
        moduleFidelizacion: true,
        moduleMensajeria: true,
      },
    })
    if (titanus) {
      tenantName = titanus.name
      tenantSlug = titanus.slug
      logoUrl = titanus.logoUrl || '/Logo.webp'
      primaryColor = titanus.primaryColor || '#ffe202'
      secondaryColor = titanus.secondaryColor || '#000000'
      moduleFidelizacion = titanus.moduleFidelizacion
      moduleMensajeria = titanus.moduleMensajeria

      const mainBranch = await prisma.branch.findFirst({
        where: { tenantId: titanus.id, isMain: true, isActive: true },
        select: { id: true, name: true },
      })
      if (mainBranch) {
        branchId = mainBranch.id
        branchName = mainBranch.name
      }
    }
  }

  return (
    <ThemeProvider
      primaryColor={primaryColor}
      secondaryColor={secondaryColor}
      logoUrl={logoUrl}
      tenantName={tenantName}
      tenantSlug={tenantSlug}
      branchId={branchId}
      branchName={branchName}
      moduleFidelizacion={moduleFidelizacion}
      moduleMensajeria={moduleMensajeria}
      role={role}
      staffName={staffName}
      modules={panelModules}
    >
      <div className="min-h-screen bg-[var(--bg-app,#03080F)] text-white flex flex-col transition-colors duration-300">
        <ClubModuleGuard />
        <TopHeaderSwitcher />
        <div className="flex flex-1 relative">
          <ClubSidebar />
          <main className="flex-1 min-w-0 bg-[var(--bg-app,#03080F)]/90">
            {children}
          </main>
        </div>
      </div>
    </ThemeProvider>
  )
}
