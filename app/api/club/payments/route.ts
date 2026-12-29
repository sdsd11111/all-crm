import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { sendWhatsAppInteractive, sendWhatsAppMessage } from '@/lib/evolution'
import { getTenantFromRequest } from '@/lib/getTenant'
import { canAccessBranch, normalizeGymRole } from '@/lib/permissions'
import { hasPanelModule } from '@/lib/panel-modules'
import { recordAudit } from '@/lib/audit'
import { isCouplePlanName, splitCoupleCashback } from '@/lib/couple-plan'
import { isValidCedula, normalizeCedula } from '@/lib/cedula'

// GET: Lista pagos pendientes en caja para el tenant autenticado y la sucursal activa
export async function GET(req: Request) {
  try {
    const { tenantId, branchId, role, panelModules } = await getTenantFromRequest(req)
    if (!normalizeGymRole(role) || !hasPanelModule(role, panelModules, 'dashboard')) {
      return NextResponse.json({ error: 'No autorizado para el módulo de Recepción & Caja' }, { status: 403 })
    }

    const whereClause: any = { tenantId, status: 'PENDING' }
    if (branchId) {
      whereClause.branchId = branchId
    }

    const payments = await prisma.payment.findMany({
      where: whereClause,
      include: {
        customer: { include: { wallets: true } },
        branch: { select: { id: true, name: true, code: true } },
      },
      orderBy: { createdAt: 'desc' },
    })

    return NextResponse.json({ payments })
  } catch (error: any) {
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}

// POST: Aprobar o rechazar un pago y acreditar cashback a la Wallet
export async function POST(req: Request) {
  try {
    const { tenantId, role, staffId, allowedBranchIds, branchId: activeBranchId, panelModules } = await getTenantFromRequest(req)
    if (!normalizeGymRole(role) || !hasPanelModule(role, panelModules, 'dashboard')) {
      return NextResponse.json({ error: 'No autorizado para el módulo de Recepción & Caja' }, { status: 403 })
    }
    const {
      paymentId,
      action,
      finalAmount,
      cashbackAmt: incomingCashbackAmt,
      productDescription,
      referrerCustomerId,
      partnerCustomerId,
      partnerName,
      partnerCedula,
      partnerPhone,
    } = await req.json()
    // action: 'APPROVE' | 'REJECT'
    // finalAmount: opcional, para cuando recepción edita el monto de retail
    // cashbackAmt: opcional, monto exacto de cashback en dólares asignado en caja
    // referrerCustomerId: opcional, socio que lo refirió para acreditarle comisión/bono

    const payment = await prisma.payment.findFirst({
      where: { id: paymentId, tenantId },
      include: {
        customer: { include: { wallets: true } },
        tenant: true,
      },
    })

    if (!payment) return NextResponse.json({ error: 'Pago no encontrado o no pertenece a su club' }, { status: 404 })

    if (!canAccessBranch(role, allowedBranchIds, payment.branchId)) {
      return NextResponse.json({ error: 'No autorizado para operar pagos de otra sede' }, { status: 403 })
    }

    const instanceName = payment.tenant.evolutionInstanceName

    if (action === 'REJECT') {
      await prisma.payment.update({
        where: { id: paymentId },
        data: { status: 'REJECTED' },
      })
      await recordAudit({
        tenantId,
        actor: { type: normalizeGymRole(role)!, id: staffId ?? null, role },
        branchId: payment.branchId || activeBranchId || null,
        action: 'PAYMENT_REJECT',
        entityType: 'Payment',
        entityId: payment.id,
        metadata: {
          type: payment.type,
          customerName: payment.customer.name,
          planName: payment.description,
          amount: Number(payment.amount),
        },
      })
      await sendWhatsAppMessage(
        payment.customer.phone,
        `❌ *${payment.tenant.name}*\n\nTu solicitud de pago no fue aprobada. Por favor acércate a recepción para más información.`,
        instanceName
      )
      return NextResponse.json({ success: true, status: 'REJECTED' })
    }

    // Calcular montos finales (monto y cashback en valor fijo o porcentaje)
    const amount = finalAmount !== undefined && finalAmount !== null && finalAmount !== '' ? Number(finalAmount) : Number(payment.amount)
    let cashbackAmt = 0
    if (incomingCashbackAmt !== undefined && incomingCashbackAmt !== null && incomingCashbackAmt !== '') {
      // Valor fijo explícito en dólares asignado por recepción o por el plan
      cashbackAmt = parseFloat(Number(incomingCashbackAmt).toFixed(2))
    } else if (payment.cashbackAmt && Number(payment.cashbackAmt) > 0) {
      // Valor ya calculado al crear el pago
      cashbackAmt = Number(payment.cashbackAmt)
    } else {
      // Fallback porcentual de seguridad
      const cashbackPct = Number(payment.cashbackPct || 0)
      cashbackAmt = parseFloat(((amount * cashbackPct) / 100).toFixed(2))
    }

    // Verificar socio referente si se proporcionó
    let referrerCustomer: any = null
    if (referrerCustomerId && payment.type === 'MEMBERSHIP') {
      referrerCustomer = await prisma.customer.findFirst({
        where: { id: referrerCustomerId, tenantId },
        include: { wallets: true },
      })
    }

    // Plan pareja: exige seleccionar a la pareja existente o crear una nueva (nombre + cédula + teléfono).
    const isCouplePayment = payment.type === 'MEMBERSHIP' && isCouplePlanName(payment.description)
    let partnerCustomer: any = null
    let newPartnerData: { name: string; cedula: string; phone: string } | null = null
    let partnerCreated = false
    if (isCouplePayment) {
      const selectedPartnerId = typeof partnerCustomerId === 'string' ? partnerCustomerId.trim() : ''
      if (!selectedPartnerId) {
        const cleanName = typeof partnerName === 'string' ? partnerName.trim().replace(/\s+/g, ' ') : ''
        const cleanCedula = normalizeCedula(partnerCedula)
        const cleanPhone = String(partnerPhone ?? '').replace(/[^0-9]/g, '')
        if (!cleanName || cleanName.length < 2 || cleanName.length > 120) {
          return NextResponse.json(
            { error: 'Este plan de pareja requiere seleccionar una pareja existente o ingresar su nombre completo.' },
            { status: 400 }
          )
        }
        if (!isValidCedula(cleanCedula)) {
          return NextResponse.json({ error: 'La cédula de la pareja debe tener 10 dígitos.' }, { status: 400 })
        }
        if (!/^\d{7,15}$/.test(cleanPhone)) {
          return NextResponse.json({ error: 'Ingresa un teléfono válido para la pareja (solo números).' }, { status: 400 })
        }
        const conflict = await prisma.customer.findFirst({
          where: { tenantId, OR: [{ cedula: cleanCedula }, { phone: cleanPhone }] },
          select: { id: true, name: true },
        })
        if (conflict) {
          return NextResponse.json(
            { error: `Ya existe un socio con esa cédula o teléfono (${conflict.name}). Búscala y selecciónala en la lista.` },
            { status: 409 }
          )
        }
        newPartnerData = { name: cleanName, cedula: cleanCedula, phone: cleanPhone }
      } else {
        if (selectedPartnerId === payment.customerId) {
          return NextResponse.json({ error: 'La pareja no puede ser el mismo socio.' }, { status: 400 })
        }
        partnerCustomer = await prisma.customer.findFirst({
          where: { id: selectedPartnerId, tenantId },
          include: { wallets: true },
        })
        if (!partnerCustomer) {
          return NextResponse.json({ error: 'La pareja seleccionada no pertenece a este gimnasio.' }, { status: 404 })
        }
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      // 1. Actualizar pago como aprobado con monto definitivo y descripción del producto
      const descFinal = productDescription
        ? `${payment.description || 'Compra'} · ${productDescription}`
        : payment.description || (payment.type === 'RETAIL' ? 'Compra en Tienda/Barra' : 'Pago de cuota')
      const updatedPayment = await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: 'APPROVED',
          approvedAt: new Date(),
          amount,
          cashbackAmt,
          description: descFinal,
          partnerCustomerId: partnerCustomer?.id ?? null,
        },
      })

      // 1.1 Si es MENSUALIDAD, calcular vigencia de membresía y vigencia del cashback
      let planDurationDays = 30
      let finalMembershipExpiry: Date | null = null
      let partnerMembershipExpiry: Date | null = null
      let finalCashbackDeadline: Date | null = null

      if (payment.type === 'MEMBERSHIP') {
        const matchedPlan = await tx.membershipPlan.findFirst({
          where: { tenantId: payment.tenantId, name: payment.description || '' },
        })
        if (matchedPlan?.durationDays) {
          planDurationDays = matchedPlan.durationDays
        }

        const now = new Date()
        // Si el socio ya tenía una membresía activa y no ha vencido, extendemos desde su fecha de vencimiento actual
        const currentCustomer = await tx.customer.findUnique({
          where: { id: payment.customerId },
          select: { membershipExpiry: true },
        })

        const baseDate = (currentCustomer?.membershipExpiry && new Date(currentCustomer.membershipExpiry) > now)
          ? new Date(currentCustomer.membershipExpiry)
          : now

        finalMembershipExpiry = new Date(baseDate.getTime() + planDurationDays * 24 * 60 * 60 * 1000)
        // Fecha límite de cashback: Vencimiento de membresía + 30 días de gracia
        finalCashbackDeadline = new Date(finalMembershipExpiry.getTime() + 30 * 24 * 60 * 60 * 1000)

        await tx.customer.update({
          where: { id: payment.customerId },
          data: {
            membershipActive: true,
            membershipExpiry: finalMembershipExpiry,
            isLead: false,
          },
        })

        if (partnerCustomer) {
          const currentPartner = await tx.customer.findUnique({
            where: { id: partnerCustomer.id },
            select: { membershipExpiry: true },
          })
          const partnerExisting = currentPartner?.membershipExpiry
            ? new Date(currentPartner.membershipExpiry)
            : null
          partnerMembershipExpiry =
            partnerExisting && partnerExisting > finalMembershipExpiry
              ? partnerExisting
              : finalMembershipExpiry

          await tx.customer.update({
            where: { id: partnerCustomer.id },
            data: {
              membershipActive: true,
              membershipExpiry: partnerMembershipExpiry,
              isLead: false,
            },
          })
        } else if (newPartnerData) {
          // Crear la pareja nueva con nombre + cédula + teléfono y wallet en $0.00.
          partnerCustomer = await tx.customer.create({
            data: {
              tenantId: payment.tenantId,
              name: newPartnerData.name,
              phone: newPartnerData.phone,
              cedula: newPartnerData.cedula,
              membershipActive: true,
              membershipExpiry: finalMembershipExpiry,
              isLead: false,
              leadSource: null,
              wallets: { create: { tenantId: payment.tenantId, balance: 0 } },
            },
            include: { wallets: true },
          })
          partnerMembershipExpiry = finalMembershipExpiry
          partnerCreated = true
        }
      }

      // 2. Obtener o crear Wallet del socio que paga
      let wallet = await tx.wallet.findUnique({
        where: { customerId: payment.customerId },
      })
      if (!wallet) {
        wallet = await tx.wallet.create({
          data: { tenantId: payment.tenantId, customerId: payment.customerId, balance: 0 },
        })
      }

      // 3. Regla Exclusiva: Si viene por REFERIDO, el cashback/beneficio se le entrega ÚNICAMENTE al referente.
      // Si NO tiene referido: en plan pareja el cashback se divide 50/50 entre pagador y pareja;
      // en el resto de casos va completo al pagador.
      const hasReferrer = Boolean(referrerCustomer && referrerCustomer.id !== payment.customerId)
      const shouldSplitCoupleCashback = Boolean(isCouplePayment && partnerCustomer && !hasReferrer)
      const coupleSplit = shouldSplitCoupleCashback ? splitCoupleCashback(cashbackAmt) : null
      const actualPayerCashback = hasReferrer ? 0 : coupleSplit ? coupleSplit.payer : cashbackAmt
      const actualPartnerCashback = coupleSplit ? coupleSplit.partner : 0
      let newBalance = Number(wallet.balance)
      let partnerNewBalance = 0

      if (actualPayerCashback > 0) {
        newBalance = parseFloat((Number(wallet.balance) + actualPayerCashback).toFixed(2))
        await tx.wallet.update({
          where: { id: wallet.id },
          data: { balance: newBalance },
        })

        // 4. Registrar en auditoría de transacciones del pagador
        await tx.walletTransaction.create({
          data: {
            tenantId: payment.tenantId,
            walletId: wallet.id,
            type: 'CASHBACK_EARNED',
            amount: actualPayerCashback,
            description: shouldSplitCoupleCashback
              ? `Cashback +$${actualPayerCashback.toFixed(2)} USD por Plan Pareja (parte pagador) - $${amount.toFixed(2)}`
              : `Cashback +$${actualPayerCashback.toFixed(2)} USD por ${payment.type === 'MEMBERSHIP' ? 'Cuota' : `Barra/Retail${productDescription ? ` (${productDescription})` : ''}`} - $${amount.toFixed(2)}`,
            referenceId: payment.id,
          },
        })
      }

      // 4.1 Si es plan pareja sin referido, acreditar la otra mitad del cashback a la pareja.
      if (actualPartnerCashback > 0 && partnerCustomer) {
        let partnerWallet = await tx.wallet.findUnique({
          where: { customerId: partnerCustomer.id },
        })
        if (!partnerWallet) {
          partnerWallet = await tx.wallet.create({
            data: { tenantId: payment.tenantId, customerId: partnerCustomer.id, balance: 0 },
          })
        }
        partnerNewBalance = parseFloat((Number(partnerWallet.balance) + actualPartnerCashback).toFixed(2))
        await tx.wallet.update({
          where: { id: partnerWallet.id },
          data: { balance: partnerNewBalance },
        })
        await tx.walletTransaction.create({
          data: {
            tenantId: payment.tenantId,
            walletId: partnerWallet.id,
            type: 'CASHBACK_EARNED',
            amount: actualPartnerCashback,
            description: `Cashback +$${actualPartnerCashback.toFixed(2)} USD por Plan Pareja (parte pareja) - $${amount.toFixed(2)}`,
            referenceId: payment.id,
          },
        })
      }

      // 5. Si hay socio referente, acreditar el beneficio a su wallet (Bono del plan / cashback)
      let referrerBonusAmt = 0
      let referrerNewBalance = 0
      if (hasReferrer) {
        // El beneficio asignado al pago (cashbackAmt del plan o monto fijo) va directo al referente
        referrerBonusAmt = cashbackAmt > 0
          ? cashbackAmt
          : parseFloat(((amount * Number(payment.tenant.referralCommPct || 10.0)) / 100).toFixed(2))

        let refWallet = await tx.wallet.findUnique({
          where: { customerId: referrerCustomer.id },
        })
        if (!refWallet) {
          refWallet = await tx.wallet.create({
            data: { tenantId: payment.tenantId, customerId: referrerCustomer.id, balance: 0 },
          })
        }

        referrerNewBalance = parseFloat((Number(refWallet.balance) + referrerBonusAmt).toFixed(2))
        await tx.wallet.update({
          where: { id: refWallet.id },
          data: { balance: referrerNewBalance },
        })

        await tx.walletTransaction.create({
          data: {
            tenantId: payment.tenantId,
            walletId: refWallet.id,
            type: 'CASHBACK_EARNED',
            amount: referrerBonusAmt,
            description: `🎁 Bono de Referido por inscripción de ${payment.customer.name} - Plan $${amount.toFixed(2)}`,
            referenceId: payment.id,
          },
        })
      }

      // 6. Si es pago de MENSUALIDAD (MEMBERSHIP), generar 2 PASES DE AMIGO por cada mes del plan
      // (ej. mensual = 2, trimestral = 6, semestral = 12, anual = 24), vigentes durante la membresía.
      // En plan pareja, la pareja también recibe sus pases.
      const payerFriendPassCodes: string[] = []
      const partnerFriendPassCodes: string[] = []
      if (payment.type === 'MEMBERSHIP') {
        const durMonths = Math.max(1, Math.round(planDurationDays / 30))
        const passCount = durMonths * 2
        const payerPassExpiry = finalMembershipExpiry ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        const partnerPassExpiry = partnerMembershipExpiry ?? payerPassExpiry

        const createPassesFor = async (sponsorId: string, expiresAt: Date, codes: string[]) => {
          for (let i = 0; i < passCount; i++) {
            const randomSuffix = Math.random().toString(36).substring(2, 7).toUpperCase()
            const code = `AMIGO-${randomSuffix}`
            await tx.friendPass.create({
              data: {
                tenantId: payment.tenantId,
                sponsorId,
                paymentId: payment.id,
                code,
                status: 'ACTIVE',
                expiresAt,
              },
            })
            codes.push(code)
          }
        }
        await createPassesFor(payment.customerId, payerPassExpiry, payerFriendPassCodes)
        if (partnerCustomer) {
          await createPassesFor(partnerCustomer.id, partnerPassExpiry, partnerFriendPassCodes)
        }
      }

      return {
        updatedPayment,
        newBalance,
        partnerNewBalance,
        payerFriendPassCodes,
        partnerFriendPassCodes,
        referrerBonusAmt,
        referrerNewBalance,
        actualPayerCashback,
        actualPartnerCashback,
        partnerCreated,
        finalMembershipExpiry,
        partnerMembershipExpiry,
        finalCashbackDeadline,
        planDurationDays,
      }
    }, {
      maxWait: 15000, // Tiempo máximo de espera para conseguir conexión del pool (15s)
      timeout: 25000, // Tiempo máximo de ejecución de la transacción completa (25s)
    })

    const tipo = payment.type === 'MEMBERSHIP' ? 'cuota mensual' : 'compra en barra'
    const prodLine = productDescription ? `\n📦 Producto: *${productDescription}*` : ''
    
    // Mensaje de Pases de Amigo si aplica
    const passExpiryLabel = result.finalMembershipExpiry
      ? `hasta el ${result.finalMembershipExpiry.toLocaleDateString('es-EC', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })}`
      : 'por 30 días'

    const buildPassesSection = (codes: string[]) => {
      if (!codes || codes.length === 0) return ''
      return `\n\n🎁 *BENEFICIO EXCLUSIVO: ${codes.length} PASES DE CORTESÍA (1 DÍA)*\n` +
        `¡Invita a ${codes.length} amigos a entrenar gratis contigo! Cada amigo debe dictar su código único en recepción al llegar:\n\n` +
        codes.map((code, index) => `🎟️ *Pase ${index + 1}:* \`${code}\``).join('\n') +
        `\n\n_(Válidos ${passExpiryLabel} · Un solo uso por código)_`
    }
    const passesSection = buildPassesSection(result.payerFriendPassCodes)

    // WhatsApp al cliente pagador
    const isSplitCoupleCashback = Boolean(isCouplePayment && !referrerCustomer && result.actualPartnerCashback > 0)
    const payerCashbackLine = result.actualPayerCashback > 0
      ? `\n🎁 ${isSplitCoupleCashback ? 'Tu parte del cashback' : 'Cashback acreditado'}: *+$${result.actualPayerCashback.toFixed(2)} USD*`
      : referrerCustomer
      ? `\n🤝 Plan activado por recomendación de: *${referrerCustomer.name}*`
      : ''

    let membershipDetails = ''
    if (payment.type === 'MEMBERSHIP' && result.finalMembershipExpiry && result.finalCashbackDeadline) {
      const expDateStr = result.finalMembershipExpiry.toLocaleDateString('es-EC', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
      const cbDateStr = result.finalCashbackDeadline.toLocaleDateString('es-EC', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
      const durMonths = Math.max(1, Math.round(result.planDurationDays / 30))

      membershipDetails = `\n\n📅 *DETALLE DE TU MEMBRESÍA:*\n` +
        `• Duración contratada: *${durMonths === 1 ? '1 Mes' : `${durMonths} Meses`}* (${result.planDurationDays} días)\n` +
        `• Fin de Mensualidad: *${expDateStr}*\n` +
        `• Vigencia de tu Cashback: *${cbDateStr}* _(Incluye 30 días de gracia después de que finalice tu mensualidad)_`
    }

    const coupleLine = partnerCustomer
      ? `\n💑 Plan Pareja junto a: *${partnerCustomer.name}*`
      : ''

    const summaryBody =
      `🏋️ *${payment.tenant.name}*\n\n` +
      `💵 ${tipo.charAt(0).toUpperCase() + tipo.slice(1)}: *$${amount.toFixed(2)} USD*${prodLine}${coupleLine}${payerCashbackLine}\n` +
      `💰 Saldo en Monedero: *$${result.newBalance.toFixed(2)} USD*${membershipDetails}`

    const fallbackFullMessage =
      `✅ *¡Pago Aprobado en Caja!*\n\n${summaryBody}${passesSection}\n\n¡Gracias por entrenar con nosotros! 💪🔥`

    await sendWhatsAppInteractive(
      payment.customer.phone,
      {
        type: 'button',
        headerText: '✅ ¡Pago Aprobado en Caja!',
        bodyText: summaryBody,
        footerText: `${payment.tenant.name} · ¡Gracias por entrenar! 💪`,
        buttons: [
          { id: '/saldo', title: 'Ver mi billetera 💰' },
          { id: 'EVAL', title: 'Calificar staff ⭐' },
        ],
      },
      fallbackFullMessage,
      instanceName
    )

    if (result.payerFriendPassCodes.length > 0) {
      const count = result.payerFriendPassCodes.length
      const passesBody =
        `¡Invita a ${count} amigos a entrenar gratis contigo! Cada amigo debe dictar su código en recepción:\n\n` +
        result.payerFriendPassCodes
          .map((code, index) => `🎟️ *Pase ${index + 1}:* \`${code}\``)
          .join('\n') +
        `\n\n⏳ Válidos ${passExpiryLabel} · 1 uso por código`

      await sendWhatsAppInteractive(
        payment.customer.phone,
        {
          type: 'button',
          headerText: `🎁 ${count} Pases de Cortesía`,
          bodyText: passesBody,
          footerText: 'Presenta el código en recepción',
          buttons: [{ id: '/saldo', title: 'Ver mi billetera 💰' }],
        },
        `🎁 *BENEFICIO EXCLUSIVO: ${count} PASES DE CORTESÍA (1 DÍA)*\n\n${passesBody}`,
        instanceName
      )
    }

    // WhatsApp a la pareja (segundo socio) si es plan pareja
    if (partnerCustomer && result.finalMembershipExpiry) {
      const partnerExpiry = result.partnerMembershipExpiry || result.finalMembershipExpiry
      const partnerExpiryStr = partnerExpiry.toLocaleDateString('es-EC', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
      const partnerCashbackLine = result.actualPartnerCashback > 0
        ? `\n🎁 Cashback acreditado: *+$${result.actualPartnerCashback.toFixed(2)} USD*`
        : ''
      const partnerBalanceLine = result.actualPartnerCashback > 0
        ? `\n💰 Saldo en Monedero: *$${result.partnerNewBalance.toFixed(2)} USD*`
        : ''
      const partnerPassesSection = buildPassesSection(result.partnerFriendPassCodes)
      await sendWhatsAppMessage(
        partnerCustomer.phone,
        `💑 *¡Plan Pareja Activado!*\n\n🏋️ *${payment.tenant.name}*\n\nTu membresía fue activada junto con *${payment.customer.name}*.\n📅 Vigente hasta: *${partnerExpiryStr}*${partnerCashbackLine}${partnerBalanceLine}${partnerPassesSection}\n\nCualquier duda, consulta en recepción. 💪`,
        instanceName
      )
    }

    // WhatsApp al socio referente si aplica
    if (referrerCustomer && result.referrerBonusAmt > 0) {
      await sendWhatsAppMessage(
        referrerCustomer.phone,
        `🎉 *¡Felicitaciones, ${referrerCustomer.name}! Recompensa por Referido*\n\n🏋️ *${payment.tenant.name}*\n\nTu amigo *${payment.customer.name}* acaba de activar su mensualidad en el gimnasio indicando que tú lo referiste.\n\n🎁 *Bono Acreditado:* *+$${result.referrerBonusAmt.toFixed(2)} USD*\n💰 *Tu nuevo saldo en Monedero:* *$${result.referrerNewBalance.toFixed(2)} USD*\n\nPuedes canjear este saldo en tu próxima mensualidad o en la barra. ¡Gracias por recomendar a Titanus! 💪`,
        instanceName
      )
    }

    await recordAudit({
      tenantId,
      actor: { type: normalizeGymRole(role)!, id: staffId ?? null, role },
      branchId: payment.branchId || activeBranchId || null,
      action: 'PAYMENT_APPROVE',
      entityType: 'Payment',
      entityId: payment.id,
      metadata: {
        type: payment.type,
        customerId: payment.customerId,
        customerName: payment.customer.name,
        planName: payment.description,
        amount,
        cashbackAmt,
        cashbackPayerAmt: result.actualPayerCashback,
        cashbackPartnerAmt: result.actualPartnerCashback,
        cashbackReferrerAmt: result.referrerBonusAmt,
        hasReferrer: Boolean(referrerCustomer),
        referrerName: referrerCustomer?.name ?? null,
        isCouplePlan: isCouplePayment,
        partnerCustomerId: partnerCustomer?.id ?? null,
        partnerName: partnerCustomer?.name ?? null,
        partnerCreated: result.partnerCreated,
        friendPassPayerCount: result.payerFriendPassCodes.length,
        friendPassPartnerCount: result.partnerFriendPassCodes.length,
      },
    })

    return NextResponse.json({ success: true, status: 'APPROVED', newBalance: result.newBalance })
  } catch (error: any) {
    console.error('Error al procesar aprobación de pago:', error)
    const status = error?.status || 500
    return NextResponse.json({ error: error.message }, { status })
  }
}
