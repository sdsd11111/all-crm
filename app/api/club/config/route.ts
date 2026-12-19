import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canManageConfiguration } from '@/lib/permissions'
import { recordAudit } from '@/lib/audit'

// Función para obtener el número real conectado actualmente a la instancia de Evolution
async function getEvolutionLiveNumber(instanceName?: string | null): Promise<string | null> {
  try {
    const evoUrl = process.env.EVOLUTION_API_URL || 'http://178.238.238.158:8080'
    const evoKey = process.env.EVOLUTION_API_KEY || ''
    const evoInst = instanceName || process.env.EVOLUTION_INSTANCE_NAME || 'gym_bot'

    const evoRes = await fetch(`${evoUrl}/instance/fetchInstances`, {
      headers: { apikey: evoKey },
      cache: 'no-store',
    })
    const data = await evoRes.json()
    const list = Array.isArray(data) ? data : data?.value || []
    const target = list.find((i: any) => i.name === evoInst)

    if (target && target.ownerJid) {
      return target.ownerJid.split('@')[0].replace(/[^0-9]/g, '')
    }
  } catch (err) {
    console.error('Error consultando Evolution API en config:', err)
  }
  return null
}

function publicTenantConfig(tenant: any) {
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    currency: tenant.currency,
    whatsappPhone: tenant.whatsappPhone,
    googleReviewUrl: tenant.googleReviewUrl,
    inactivityThresholdDays: tenant.inactivityThresholdDays,
    logoUrl: tenant.logoUrl,
    primaryColor: tenant.primaryColor,
    secondaryColor: tenant.secondaryColor,
    moduleFidelizacion: tenant.moduleFidelizacion,
    moduleMensajeria: tenant.moduleMensajeria,
    plan: tenant.plan,
    referralCommPct: tenant.referralCommPct,
    storeReferralCommPct: tenant.storeReferralCommPct,
    isActive: tenant.isActive,
    createdAt: tenant.createdAt,
    updatedAt: tenant.updatedAt,
  }
}

// GET /api/club/config: configuración visible del gimnasio (sin credenciales ni hashes)
export async function GET(req: Request) {
  try {
    const { tenantId, role } = await getTenantFromRequest(req)

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
    })

    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    // Sincronizar numero real de Evolution solo para el administrador
    const livePhone = role === 'OWNER' || role === 'ADMIN'
      ? await getEvolutionLiveNumber(tenant.evolutionInstanceName)
      : null

    if (livePhone && livePhone !== tenant.whatsappPhone) {
      await prisma.tenant.update({
        where: { id: tenantId },
        data: { whatsappPhone: livePhone },
      })
      tenant.whatsappPhone = livePhone
    }

    const isCustomBranded = Boolean(tenant.logoUrl)
    const effectiveLogoUrl = tenant.logoUrl || '/branding/logo_negative.png'
    const effectivePrimaryColor = tenant.primaryColor || (isCustomBranded ? '#ffe202' : '#00F5D4')
    const effectiveSecondaryColor = tenant.secondaryColor || (isCustomBranded ? '#000000' : '#00E5FF')

    return NextResponse.json({
      ...publicTenantConfig(tenant),
      isCustomBranded,
      logoUrl: effectiveLogoUrl,
      primaryColor: effectivePrimaryColor,
      secondaryColor: effectiveSecondaryColor,
    })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// POST /api/club/config: Actualiza porcentajes de Cashback y Google Review URL (Admin only)
export async function POST(req: Request) {
  try {
    const { tenantId, role, staffId, branchId } = await getTenantFromRequest(req)
    if (!canManageConfiguration(role)) {
      return NextResponse.json(
        { error: 'No autorizado: solo el administrador puede cambiar la configuración' },
        { status: 403 }
      )
    }

    const body = await req.json()
    const {
      referralCommPct,
      storeReferralCommPct,
      googleReviewUrl,
      whatsappPhone,
      primaryColor,
      secondaryColor,
      logoUrl,
    } = body

    const before = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        referralCommPct: true,
        storeReferralCommPct: true,
        googleReviewUrl: true,
        whatsappPhone: true,
        primaryColor: true,
        secondaryColor: true,
        logoUrl: true,
      },
    })

    const updated = await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        referralCommPct: referralCommPct !== undefined ? Number(referralCommPct) : undefined,
        storeReferralCommPct: storeReferralCommPct !== undefined ? Number(storeReferralCommPct) : undefined,
        googleReviewUrl: googleReviewUrl !== undefined ? googleReviewUrl : undefined,
        whatsappPhone: whatsappPhone !== undefined ? whatsappPhone : undefined,
        primaryColor: primaryColor !== undefined ? primaryColor : undefined,
        secondaryColor: secondaryColor !== undefined ? secondaryColor : undefined,
        logoUrl: logoUrl !== undefined ? logoUrl : undefined,
      },
    })

    const changedFields = Object.keys(body || {}).filter(
      (key) => !['password', 'token', 'secret'].includes(key)
    )

    const changes: Record<string, { from: unknown; to: unknown }> = {}
    const numericKeys = ['referralCommPct', 'storeReferralCommPct']
    for (const key of [
      'referralCommPct',
      'storeReferralCommPct',
      'googleReviewUrl',
      'whatsappPhone',
      'primaryColor',
      'secondaryColor',
      'logoUrl',
    ] as const) {
      if (body[key] === undefined) continue
      const nextValue = numericKeys.includes(key) ? Number(body[key]) : body[key]
      const previousValue = before
        ? numericKeys.includes(key)
          ? Number((before as any)[key])
          : (before as any)[key]
        : null
      if (String(previousValue ?? '') !== String(nextValue ?? '')) {
        changes[key] = { from: previousValue ?? null, to: nextValue ?? null }
      }
    }

    await recordAudit({
      tenantId,
      actor: { type: 'OWNER', id: staffId ?? null, role },
      branchId: branchId ?? null,
      action: 'CONFIG_UPDATE',
      entityType: 'Tenant',
      entityId: tenantId,
      metadata: { fields: changedFields, changes },
    })

    return NextResponse.json({ success: true, tenant: publicTenantConfig(updated) })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
