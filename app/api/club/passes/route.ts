import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { sendWhatsAppMessage } from '@/lib/evolution'
import { getTenantFromRequest } from '@/lib/getTenant'
import { isGymAdmin, normalizeGymRole } from '@/lib/permissions'
import { canManagerAccessCustomer } from '@/lib/branch-scope'
import { hasPanelModule } from '@/lib/panel-modules'
import { recordAudit } from '@/lib/audit'

export async function GET(req: Request) {
  try {
    const { tenantId, role, branchId, allowedBranchIds, panelModules } = await getTenantFromRequest(req)
    if (!normalizeGymRole(role) || !hasPanelModule(role, panelModules, 'dashboard')) {
      return NextResponse.json({ error: 'No autorizado para el módulo de Recepción & Caja' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const code = searchParams.get('code')

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
    })
    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    if (!code) {
      const whereClause: any = { tenantId: tenant.id }
      if (!isGymAdmin(role)) {
        if (!branchId || !allowedBranchIds.includes(branchId)) {
          return NextResponse.json({ passes: [] })
        }
        whereClause.sponsor = { payments: { some: { tenantId: tenant.id, branchId } } }
      }
      const passes = await prisma.friendPass.findMany({
        where: whereClause,
        include: {
          sponsor: {
            select: { id: true, name: true, phone: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      })
      return NextResponse.json({ passes })
    }

    const normalizedCode = code.trim().toUpperCase()
    const pass = await prisma.friendPass.findUnique({
      where: { code: normalizedCode },
      include: {
        sponsor: {
          select: { id: true, name: true, phone: true },
        },
      },
    })

    if (!pass || pass.tenantId !== tenant.id) {
      return NextResponse.json({
        valid: false,
        error: 'El código no existe o no pertenece a este gimnasio.',
      }, { status: 404 })
    }

    const allowedCustomer = await canManagerAccessCustomer({
      tenantId,
      role,
      activeBranchId: branchId,
      allowedBranchIds,
      customerId: pass.sponsorId,
    })
    if (!allowedCustomer) {
      return NextResponse.json({ valid: false, error: 'No autorizado para esta sede' }, { status: 403 })
    }

    if (pass.status === 'REDEEMED') {
      return NextResponse.json({
        valid: false,
        error: `Este pase ya fue utilizado el ${new Date(pass.redeemedAt || '').toLocaleDateString('es-ES')} por ${pass.redeemedByName || 'un usuario'}.`,
        pass,
      }, { status: 400 })
    }

    if (new Date() > pass.expiresAt) {
      return NextResponse.json({
        valid: false,
        error: `Este pase expiró el ${new Date(pass.expiresAt).toLocaleDateString('es-ES')}.`,
        pass,
      }, { status: 400 })
    }

    return NextResponse.json({
      valid: true,
      pass: {
        id: pass.id,
        code: pass.code,
        status: pass.status,
        expiresAt: pass.expiresAt,
        sponsor: pass.sponsor,
      },
    })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

export async function POST(req: Request) {
  try {
    const { tenantId, role, staffId, branchId, allowedBranchIds, panelModules } = await getTenantFromRequest(req)
    const normalizedRole = normalizeGymRole(role)
    if (!normalizedRole || !hasPanelModule(role, panelModules, 'dashboard')) {
      return NextResponse.json({ error: 'No autorizado para el módulo de Recepción & Caja' }, { status: 403 })
    }

    const body = await req.json()
    const { passId, redeemedByName, redeemedByPhone } = body

    if (!passId || !redeemedByName) {
      return NextResponse.json({ error: 'Faltan campos requeridos (passId, redeemedByName)' }, { status: 400 })
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
    })
    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    const pass = await prisma.friendPass.findUnique({
      where: { id: passId },
      include: {
        sponsor: true,
      },
    })

    if (!pass || pass.tenantId !== tenant.id) {
      return NextResponse.json({ error: 'Pase no encontrado' }, { status: 404 })
    }

    const allowedCustomer = await canManagerAccessCustomer({
      tenantId,
      role,
      activeBranchId: branchId,
      allowedBranchIds,
      customerId: pass.sponsorId,
    })
    if (!allowedCustomer) {
      return NextResponse.json({ error: 'No autorizado para canjear pases de otra sede' }, { status: 403 })
    }

    if (pass.status === 'REDEEMED') {
      return NextResponse.json({ error: 'Este pase ya fue utilizado previamente' }, { status: 400 })
    }

    if (new Date() > pass.expiresAt) {
      return NextResponse.json({ error: 'Este pase está vencido' }, { status: 400 })
    }

    const cleanPhone = redeemedByPhone ? String(redeemedByPhone).replace(/\D/g, '') : ''
    const friendName = redeemedByName.trim()

    const updatedPass = await prisma.friendPass.update({
      where: { id: passId },
      data: {
        status: 'REDEEMED',
        redeemedByName: friendName,
        redeemedByPhone: cleanPhone || null,
        redeemedAt: new Date(),
      },
    })

    // Guardar/actualizar al amigo como lead en la base de clientes para que el chatbot lo reconozca.
    let leadCustomer: any = null
    if (cleanPhone) {
      const existingCustomer = await prisma.customer.findFirst({
        where: { tenantId, phone: cleanPhone },
      })
      if (existingCustomer) {
        if (!existingCustomer.membershipActive) {
          leadCustomer = await prisma.customer.update({
            where: { id: existingCustomer.id },
            data: {
              isLead: true,
              leadSource: existingCustomer.leadSource || 'GYMBRO',
            },
          })
        } else {
          leadCustomer = existingCustomer
        }
      } else {
        leadCustomer = await prisma.$transaction(async (tx) => {
          const created = await tx.customer.create({
            data: {
              tenantId,
              name: friendName,
              phone: cleanPhone,
              membershipActive: false,
              isLead: true,
              leadSource: 'GYMBRO',
            },
          })
          await tx.wallet.create({
            data: { tenantId, customerId: created.id, balance: 0 },
          })
          return created
        })
      }
    }

    if (cleanPhone && tenant.evolutionInstanceName) {
      try {
        await sendWhatsAppMessage(
          cleanPhone,
          `✨ *¡BIENVENIDO A ${tenant.name.toUpperCase()}!*\n\nHola *${friendName}*! 👋\n\nTu *Pase de Cortesía de 1 Día* ha sido canjeado exitosamente en recepción por invitación de *${pass.sponsor.name}*.\n\nDisfruta tu entrenamiento al máximo hoy. 💪🔥`,
          tenant.evolutionInstanceName
        )
      } catch (err) {
        console.warn('No se pudo enviar WhatsApp al amigo:', err)
      }
    }

    await recordAudit({
      tenantId,
      actor: { type: normalizedRole, id: staffId ?? null, role },
      branchId: branchId ?? null,
      action: 'FRIEND_PASS_REDEEM',
      entityType: 'FriendPass',
      entityId: pass.id,
      metadata: {
        sponsorId: pass.sponsorId,
        sponsorName: pass.sponsor.name,
        codigoPase: pass.code,
        friendName,
        leadCustomerId: leadCustomer?.id ?? null,
        leadSaved: Boolean(leadCustomer),
      },
    })

    return NextResponse.json({
      success: true,
      pass: updatedPass,
      leadSaved: Boolean(leadCustomer),
      message: leadCustomer
        ? 'Pase canjeado con éxito. Acceso concedido y amigo registrado como lead.'
        : 'Pase canjeado con éxito. Acceso concedido al amigo.',
    })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
