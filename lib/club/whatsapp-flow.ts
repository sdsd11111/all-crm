import { prisma } from '@/lib/prisma'
import { isValidCedula, normalizeCedula } from '@/lib/cedula'
import type { ZernioCarouselCard, ZernioInteractivePayload } from '@/lib/chatbot/zernio'

export type ClubMessenger = {
  sendText: (text: string) => Promise<void>
  sendMedia: (mediaUrl: string, caption: string) => Promise<void>
  sendInteractive?: (interactive: ZernioInteractivePayload, fallbackText: string) => Promise<void>
  sendCarousel?: (input: {
    bodyText: string
    cards: ZernioCarouselCard[]
    fallbackInteractive?: ZernioInteractivePayload
    fallbackText: string
  }) => Promise<void>
  sendMediaButtons?: (input: {
    imageUrl: string
    bodyText: string
    footerText?: string
    buttons: Array<{ id: string; title: string }>
    fallbackText: string
  }) => Promise<void>
}

export type ClubFlowInput = {
  tenant: {
    id: string
    name: string
    referralCommPct: unknown
    storeReferralCommPct: unknown
    googleReviewUrl: string | null
  }
  phone: string
  rawText: string
  isTestPhone: boolean
  messenger: ClubMessenger
}

export type ClubFlowResult = {
  status: string
  payload?: Record<string, unknown>
}

const ROLE_LABELS: Record<string, string> = {
  RECEPCION: 'Recepción',
  ENTRENADOR: 'Entrenador',
  TRAINER: 'Entrenador',
  LIMPIEZA: 'Limpieza',
  GERENCIA: 'Gerencia',
  MANAGER: 'Gerencia',
}

async function deliverInteractiveOrText(
  messenger: ClubMessenger,
  interactive: ZernioInteractivePayload,
  fallbackText: string
): Promise<void> {
  if (messenger.sendInteractive) {
    await messenger.sendInteractive(interactive, fallbackText)
    return
  }
  await messenger.sendText(fallbackText)
}

const BRANCH_BOT_IMAGES: Array<{ match: RegExp; file: string }> = [
  { match: /\b(jaguares|utpl)\b/, file: 'Jaguares bot.webp' },
  { match: /\bsur\b/, file: 'Sur bot.webp' },
  { match: /\bcentro\b/, file: 'Centro bot.webp' },
]

function resolveBranchBotImageUrl(branch: { name: string; code?: string | null }): string | null {
  const label = `${branch.name} ${branch.code || ''}`.toLowerCase()
  const found = BRANCH_BOT_IMAGES.find((item) => item.match.test(label))
  if (!found) return null
  const baseAppUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://app.titanusfitness.com').replace(/\/$/, '')
  return `${baseAppUrl}/${encodeURIComponent(found.file)}`
}

async function promptBranchSelection(
  tenantId: string,
  phone: string,
  customerName: string,
  branches: Array<{ id: string; name: string; code?: string | null; isMain: boolean }>,
  actionType: string,
  messenger: ClubMessenger,
  includeGreeting: boolean
): Promise<void> {
  let branchMenu = `📍 *¿EN QUÉ SEDE TE ENCUENTRAS HOY?*\n\n`
  if (includeGreeting) {
    branchMenu += `Hola *${customerName}*! Para atenderte en la recepción correcta, selecciona tu sede:\n\n`
  } else {
    branchMenu += `Selecciona tu sede:\n\n`
  }
  branches.forEach((b, idx) => {
    const crown = b.isMain ? ' 👑 (Matriz)' : ''
    branchMenu += `*${idx + 1}.* Sede ${b.name}${crown}\n`
  })
  branchMenu += `\n_Responde solo con el número (ej: *1* o *2*)._`

  let fallbackInteractive: ZernioInteractivePayload | null = null
  if (branches.length <= 3) {
    fallbackInteractive = {
      type: 'button',
      headerText: '📍 Selecciona tu sede',
      bodyText: includeGreeting
        ? `Hola ${customerName}, ¿en qué sede te encuentras hoy?`
        : '¿En qué sede te encuentras hoy?',
      buttons: branches.map((b, idx) => ({
        id: `club_choice:${idx + 1}`,
        title: `Sede ${b.name}`,
      })),
    }
  } else if (branches.length <= 10) {
    fallbackInteractive = {
      type: 'list',
      headerText: '📍 Selecciona tu sede',
      bodyText: includeGreeting
        ? `Hola ${customerName}, elige la sede donde te encuentras hoy:`
        : 'Elige la sede donde te encuentras hoy:',
      buttonLabel: 'Elegir sede',
      sectionTitle: 'Sedes disponibles',
      rows: branches.map((b, idx) => ({
        id: `club_choice:${idx + 1}`,
        title: `Sede ${b.name}`,
        description: b.isMain ? 'Sede Matriz' : 'Sucursal',
      })),
    }
  }

  const branchImages = branches.map((b) => resolveBranchBotImageUrl(b))
  const allHaveImages = branchImages.every((url): url is string => Boolean(url))

  if (messenger.sendCarousel && branches.length >= 2 && branches.length <= 10 && allHaveImages) {
    await messenger.sendCarousel({
      bodyText: includeGreeting
        ? `👋 Hola *${customerName}*! Desliza las tarjetas para elegir tu *sede* y toca *Elegir sede*:`
        : `📍 Desliza las tarjetas para elegir tu *sede* y toca *Elegir sede*:`,
      cards: branches.map((b, idx) => ({
        imageUrl: branchImages[idx] as string,
        bodyText: `📍 *Sede ${b.name}*${b.isMain ? '\n👑 Sede Matriz' : ''}`,
        buttonId: `club_choice:${idx + 1}`,
        buttonTitle: 'Elegir sede',
      })),
      fallbackInteractive: fallbackInteractive ?? undefined,
      fallbackText: branchMenu,
    })
  } else if (fallbackInteractive) {
    await deliverInteractiveOrText(messenger, fallbackInteractive, branchMenu)
  } else {
    await messenger.sendText(branchMenu)
  }

  await prisma.qrToken.deleteMany({
    where: { tenantId, token: { startsWith: `BRANCH_SEL_${phone}|` } },
  })
  await prisma.qrToken.create({
    data: {
      tenantId,
      type: 'BRANCH_SELECTION',
      token: `BRANCH_SEL_${phone}|ACTION:${actionType}`,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
  })
}

async function dispatchBranchFlow(
  tenant: ClubFlowInput['tenant'],
  customer: { id: string; name: string },
  phone: string,
  messenger: ClubMessenger,
  branch: { id: string; name: string } | null,
  actionType: string,
  currentBalance: number
): Promise<ClubFlowResult> {
  const branchId = branch?.id || null
  const branchName = branch?.name || 'Centro'

  if (actionType === 'EVAL') {
    const whereCoaches: { tenantId: string; isActive: boolean; branchId?: string } = {
      tenantId: tenant.id,
      isActive: true,
    }
    if (branchId) {
      whereCoaches.branchId = branchId
    }

    const staffList = await prisma.staff.findMany({
      where: whereCoaches,
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    })

    if (staffList.length === 0) {
      await messenger.sendText(
        `❌ No hay personal registrado en la *Sede ${branchName}* en este momento. Consulta en recepción.`
      )
      return { status: 'no_coaches_in_branch' }
    }

    let msg = `👋 *CALIFICA NUESTRO SERVICIO - SEDE ${branchName.toUpperCase()}*\n\n`
    msg += `¿A qué colaborador o área deseas calificar hoy? Responde con su *número*:\n\n`
    staffList.forEach((c, idx) => {
      const puesto = ROLE_LABELS[c.role] || c.role || 'Personal'
      msg += `*${idx + 1}.* ${c.name} _(${puesto})_\n`
    })
    msg += `\n_Ejemplo: Responde *1* para el primer colaborador._`

    const baseAppUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://app.titanusfitness.com').replace(/\/$/, '')
    const resolveImageUrl = (raw?: string | null): string | null => {
      const clean = raw?.trim()
      if (!clean) return null
      return clean.startsWith('/') ? `${baseAppUrl}${clean}` : clean
    }

    const listFallback: ZernioInteractivePayload = {
      type: 'list',
      headerText: `⭐ Sede ${branchName}`,
      bodyText: `👋 Hola ${customer.name}, elige al colaborador o área que deseas calificar hoy:`,
      footerText: `💪 ${tenant.name}`,
      buttonLabel: 'Elegir personal ⭐',
      sectionTitle: 'Equipo del club',
      rows: staffList.map((c, idx) => ({
        id: `club_choice:${idx + 1}`,
        title: c.name,
        description: ROLE_LABELS[c.role] || c.role || 'Personal',
      })),
    }

    const staffImages = staffList.map((c) => resolveImageUrl(c.avatarUrl))
    const allHaveImages = staffImages.every((url): url is string => Boolean(url))

    if (messenger.sendCarousel && staffList.length >= 2 && staffList.length <= 10 && allHaveImages) {
      await messenger.sendCarousel({
        bodyText: `👋 Hola *${customer.name}*! Desliza las tarjetas para ver a nuestro equipo de *Sede ${branchName}* y toca *Calificar ⭐*:`,
        cards: staffList.map((c, idx) => {
          const puesto = ROLE_LABELS[c.role] || c.role || 'Personal'
          return {
            imageUrl: staffImages[idx],
            bodyText: `👤 *${c.name}*\n🏷️ ${puesto} · Sede ${branchName}`,
            buttonId: `club_choice:${idx + 1}`,
            buttonTitle: 'Calificar ⭐',
          }
        }),
        fallbackInteractive: listFallback,
        fallbackText: msg,
      })
    } else if (messenger.sendMediaButtons && staffList.length === 1 && staffImages[0]) {
      const c = staffList[0]
      const puesto = ROLE_LABELS[c.role] || c.role || 'Personal'
      await messenger.sendMediaButtons({
        imageUrl: staffImages[0],
        bodyText: `👤 *${c.name}*\n🏷️ ${puesto} · Sede ${branchName}`,
        footerText: `💪 ${tenant.name}`,
        buttons: [{ id: 'club_choice:1', title: 'Calificar ⭐' }],
        fallbackText: msg,
      })
    } else if (staffList.length <= 10) {
      await deliverInteractiveOrText(messenger, listFallback, msg)
    } else {
      await messenger.sendText(msg)
    }

    await prisma.qrToken.deleteMany({
      where: { tenantId: tenant.id, token: { startsWith: `EVAL_COACH_SEL_${phone}` } },
    })
    await prisma.qrToken.create({
      data: {
        tenantId: tenant.id,
        type: 'EVAL_SELECT_COACH',
        token: `EVAL_COACH_SEL_${phone}|BRANCH:${branchId || ''}|${Date.now()}`,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })

    return { status: 'coaches_listed', payload: { branch: branchName } }
  }

  if (actionType === 'MEM') {
    const allPlans = await prisma.membershipPlan.findMany({
      where: { tenantId: tenant.id, isActive: true },
      orderBy: { price: 'asc' },
    })

    const plans = branchId
      ? allPlans.filter((p) => {
          if (!p.branchId) return true
          const ids = p.branchId.split(',').map((s) => s.trim())
          return ids.includes(branchId)
        })
      : allPlans

    if (plans.length === 0) {
      await messenger.sendText(
        `❌ No hay planes de membresía disponibles para la *Sede ${branchName}* en este momento. Consulta en recepción.`
      )
      return { status: 'no_plans_in_branch' }
    }

    let msg = `📋 *PLANES DE MENSUALIDAD - SEDE ${branchName.toUpperCase()}*\n\n`
    msg += `👋 Hola *${customer.name}*! Responde con el *número* del plan que deseas abonar en caja:\n\n`

    plans.forEach((p, idx) => {
      msg += `*${idx + 1}.* ${p.name} — *$${Number(p.price).toFixed(2)} USD*\n`
    })
    msg += `\n_Responde con el número de tu plan (ej: *1* o *2*)._`

    if (plans.length <= 10) {
      await deliverInteractiveOrText(
        messenger,
        {
          type: 'list',
          headerText: `📋 Planes · Sede ${branchName}`,
          bodyText: `👋 Hola ${customer.name}, elige el plan de mensualidad que deseas abonar en caja:`,
          footerText: `💪 ${tenant.name}`,
          buttonLabel: 'Ver planes',
          sectionTitle: 'Planes disponibles',
          rows: plans.map((p, idx) => ({
            id: `club_choice:${idx + 1}`,
            title: p.name,
            description: `💵 $${Number(p.price).toFixed(2)} USD`,
          })),
        },
        msg
      )
    } else {
      await messenger.sendText(msg)
    }

    await prisma.qrToken.deleteMany({
      where: { tenantId: tenant.id, token: { startsWith: `PLAN_SEL_${phone}` } },
    })
    await prisma.qrToken.create({
      data: {
        tenantId: tenant.id,
        type: 'PLAN_SELECTION',
        token: `PLAN_SEL_${phone}|BRANCH:${branchId || ''}`,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })

    return { status: 'plans_listed', payload: { branch: branchName } }
  }

  if (actionType === 'RET') {
    const cashbackPct = Number(tenant.storeReferralCommPct)

    await prisma.payment.create({
      data: {
        tenantId: tenant.id,
        branchId,
        customerId: customer.id,
        type: 'RETAIL',
        amount: 0,
        cashbackPct,
        cashbackAmt: 0,
        status: 'PENDING',
        description: `Consumo en Barra de Suplementos · Sede ${branchName}`,
      },
    })

    await messenger.sendText(
      `🥤 *COMPRA EN BARRA - SEDE ${branchName.toUpperCase()}*\n\nHola *${customer.name}*!\n\nTu consumo fue enviado al monitor de recepción de la *Sede ${branchName}*. El staff confirmará los productos y el cashback que recibirás en tu Billetera Digital.\n\n💰 Saldo actual: *$${currentBalance.toFixed(2)} USD*`
    )

    return { status: 'retail_queued', payload: { branch: branchName } }
  }

  return { status: 'ok' }
}

async function continuePendingQrFlow(
  tenant: ClubFlowInput['tenant'],
  customer: { id: string; name: string },
  phone: string,
  messenger: ClubMessenger,
  pendingAction: string,
  pendingToken: string,
  currentBalance: number
): Promise<ClubFlowResult> {
  const branches = await prisma.branch.findMany({
    where: { tenantId: tenant.id, isActive: true },
    orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
  })

  const explicitBranch =
    branches.find((b) => pendingToken.includes(`-${b.code}`) || pendingToken.endsWith(b.code)) ?? null

  if (explicitBranch) {
    return dispatchBranchFlow(
      tenant,
      customer,
      phone,
      messenger,
      explicitBranch,
      pendingAction,
      currentBalance
    )
  }
  if (branches.length <= 1) {
    return dispatchBranchFlow(
      tenant,
      customer,
      phone,
      messenger,
      branches[0] || null,
      pendingAction,
      currentBalance
    )
  }

  await promptBranchSelection(
    tenant.id,
    phone,
    customer.name,
    branches,
    pendingAction,
    messenger,
    false
  )
  return { status: 'name_captured_branch_prompted' }
}

/**
 * Ejecuta el flujo completo de fidelización y evaluación del Club (QR, saldo, sedes,
 * planes de mensualidad, evaluación de personal). Soporta mensajería interactiva nativa
 * (botones/listas) cuando el transporte la provee (Zernio) y texto plano en Evolution.
 */
export async function handleClubIncomingMessage(input: ClubFlowInput): Promise<ClubFlowResult> {
  const { tenant, phone, rawText, isTestPhone, messenger } = input
  const lowerText = rawText.toLowerCase()

  let customer = await prisma.customer.findFirst({
    where: { tenantId: tenant.id, phone },
    include: { wallets: { where: { tenantId: tenant.id } } },
  })

  if (!customer) {
    customer = await prisma.customer.create({
      data: {
        tenantId: tenant.id,
        name: `Socio ${tenant.name}`,
        phone,
        wallets: { create: { tenantId: tenant.id, balance: 0 } },
      },
      include: { wallets: true },
    })
  }

  const currentBalance = customer.wallets?.[0] ? Number(customer.wallets[0].balance) : 0
  const hasRealName =
    Boolean(customer.name) &&
    !customer.name.startsWith('Socio ') &&
    customer.name.trim().length > 2
  const hasCedula = Boolean(customer.cedula && isValidCedula(customer.cedula))

  // PASO 0.5: CAPTURA DE CÉDULA
  const pendingCedulaCapture = await prisma.qrToken.findFirst({
    where: {
      tenantId: tenant.id,
      type: 'AWAITING_CEDULA',
      token: { startsWith: `CEDULA_${phone}|` },
      expiresAt: { gt: new Date() },
    },
  })

  if (pendingCedulaCapture) {
    const cedula = normalizeCedula(rawText)
    if (!isValidCedula(cedula)) {
      await messenger.sendText(
        `❌ La cédula debe tener *10 dígitos*.\n\nPor favor escríbela de nuevo (solo números). Ejemplo: _1712345678_`
      )
      return { status: 'invalid_cedula' }
    }

    const duplicateCedula = await prisma.customer.findFirst({
      where: { tenantId: tenant.id, cedula, NOT: { id: customer.id } },
      select: { id: true },
    })
    if (duplicateCedula) {
      await prisma.qrToken.deleteMany({
        where: { tenantId: tenant.id, token: { startsWith: `CEDULA_${phone}|` } },
      })
      await messenger.sendText(
        `⚠️ Esa cédula ya está registrada en nuestro sistema con otro número.\n\nPor favor consulta en recepción para ayudarte.`
      )
      return { status: 'cedula_duplicate' }
    }

    await prisma.customer.update({
      where: { id: customer.id },
      data: { cedula },
    })
    customer.cedula = cedula

    const actionMatch = pendingCedulaCapture.token.match(/\|ACTION:([^|]+)/)
    const tokenMatch = pendingCedulaCapture.token.match(/\|TOKEN:([^|]+)/)
    const pendingAction = actionMatch ? actionMatch[1] : 'MEM'
    const pendingToken = tokenMatch ? tokenMatch[1] : ''

    await prisma.qrToken.deleteMany({
      where: { tenantId: tenant.id, token: { startsWith: `CEDULA_${phone}|` } },
    })

    await messenger.sendText(`✅ *Cédula registrada:* ${cedula}\n\n💪 Ahora continuemos con tu solicitud...`)
    return continuePendingQrFlow(
      tenant,
      customer,
      phone,
      messenger,
      pendingAction,
      pendingToken,
      currentBalance
    )
  }

  // PASO 0: CAPTURA DE NOMBRE
  const pendingNameCapture = await prisma.qrToken.findFirst({
    where: {
      tenantId: tenant.id,
      type: 'AWAITING_NAME',
      token: { startsWith: `NAME_${phone}|` },
      expiresAt: { gt: new Date() },
    },
  })

  if (pendingNameCapture) {
    const nameInput = rawText.trim()
    if (nameInput.length >= 2 && !/^\d+$/.test(nameInput)) {
      await prisma.customer.update({
        where: { id: customer.id },
        data: { name: nameInput },
      })
      customer.name = nameInput

      const actionMatch = pendingNameCapture.token.match(/\|ACTION:([^|]+)/)
      const tokenMatch = pendingNameCapture.token.match(/\|TOKEN:([^|]+)/)
      const pendingAction = actionMatch ? actionMatch[1] : 'MEM'
      const pendingToken = tokenMatch ? tokenMatch[1] : ''

      await prisma.qrToken.deleteMany({
        where: { tenantId: tenant.id, token: { startsWith: `NAME_${phone}|` } },
      })

      if (!hasCedula) {
        await prisma.qrToken.deleteMany({
          where: { tenantId: tenant.id, token: { startsWith: `CEDULA_${phone}|` } },
        })
        await prisma.qrToken.create({
          data: {
            tenantId: tenant.id,
            type: 'AWAITING_CEDULA',
            token: `CEDULA_${phone}|ACTION:${pendingAction}|TOKEN:${pendingToken}`,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          },
        })
        await messenger.sendText(
          `✅ *¡Perfecto, ${nameInput}!* Tu nombre quedó registrado.\n\nPara completar tu registro, escribe tu *número de cédula* (10 dígitos):\n_(Ejemplo: 1712345678)_`
        )
        return { status: 'awaiting_cedula_after_name' }
      }

      await messenger.sendText(
        `✅ *¡Perfecto, ${nameInput}!* Tu nombre quedó registrado en nuestro sistema. 🎉\n\nAhora continuemos con tu solicitud...`
      )
      return continuePendingQrFlow(
        tenant,
        customer,
        phone,
        messenger,
        pendingAction,
        pendingToken,
        currentBalance
      )
    }

    await messenger.sendText(
      `Por favor escribe tu *nombre y apellido completo* para registrarte. Ejemplo: _Ana García_`
    )
    return { status: 'name_too_short' }
  }

  // CONSULTA DE DETALLE DE MEMBRESÍA O PASES DESDE BOTONES NATIVOS
  if (lowerText === 'club_info:membresia') {
    const expiry = customer.membershipExpiry ? new Date(customer.membershipExpiry) : null
    const now = new Date()
    let detailBody = `👤 *${customer.name}*\n\n`
    if (expiry) {
      const expDateStr = expiry.toLocaleDateString('es-EC', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
      const cashbackDeadline = new Date(expiry.getTime() + 30 * 24 * 60 * 60 * 1000)
      const cbDateStr = cashbackDeadline.toLocaleDateString('es-EC', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
      const daysExpiryRemaining = Math.ceil((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
      const daysCbRemaining = Math.ceil(
        (cashbackDeadline.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
      )
      if (daysExpiryRemaining > 0) {
        detailBody +=
          `• Estado: *Activa* ✅\n` +
          `• Fin de Mensualidad: *${expDateStr}* (${daysExpiryRemaining} días)\n` +
          `• Vigencia Cashback: *${cbDateStr}* _(30 días de gracia)_`
      } else if (daysCbRemaining > 0) {
        detailBody +=
          `• Estado: *Finalizada el ${expDateStr}* ⚠️\n` +
          `• Gracia Cashback: *${daysCbRemaining} días* (hasta *${cbDateStr}*)`
      } else {
        detailBody += `• Estado: *Inactiva* (Finalizó el ${expDateStr})`
      }
    } else {
      detailBody += `• No registras una mensualidad activa en este momento.`
    }

    await deliverInteractiveOrText(
      messenger,
      {
        type: 'button',
        headerText: '📅 Detalle de Membresía',
        bodyText: detailBody,
        footerText: `💪 ${tenant.name}`,
        buttons: [
          { id: '/saldo', title: 'Ver billetera 💰' },
          { id: 'club_info:pases', title: 'Mis pases 🎟️' },
        ],
      },
      `📅 *DETALLE DE TU MEMBRESÍA*\n\n${detailBody}`
    )
    return { status: 'membership_detail_sent' }
  }

  if (lowerText === 'club_info:pases' || ['pases', 'mis pases', 'pase amigo', 'cupones'].includes(lowerText)) {
    const now = new Date()
    const activePasses = await prisma.friendPass.findMany({
      where: {
        tenantId: tenant.id,
        sponsorId: customer.id,
        status: 'ACTIVE',
        expiresAt: { gt: now },
      },
      orderBy: { expiresAt: 'asc' },
      select: { code: true, expiresAt: true },
    })

    let passesBody = ''
    if (activePasses.length > 0) {
      const visiblePasses = activePasses.slice(0, 8)
      const passLines = visiblePasses
        .map((p, idx) => {
          const validStr = new Date(p.expiresAt).toLocaleDateString('es-EC', {
            day: '2-digit',
            month: 'short',
          })
          return `🎟️ *Pase ${idx + 1}:* \`${p.code}\` _(hasta ${validStr})_`
        })
        .join('\n')
      const extraLine =
        activePasses.length > visiblePasses.length
          ? `\n_...y ${activePasses.length - visiblePasses.length} pase(s) más disponibles._`
          : ''
      passesBody =
        `Tienes *${activePasses.length}* pase(s) de cortesía (1 día) para invitar a tus amigos.\n\n` +
        `${passLines}${extraLine}\n\n` +
        `_Cada amigo debe dictar su código en recepción al llegar._`
    } else {
      passesBody = `No tienes pases de cortesía activos en este momento.`
    }

    await deliverInteractiveOrText(
      messenger,
      {
        type: 'button',
        headerText: `🎟️ Pases de Amigo (${activePasses.length})`,
        bodyText: passesBody,
        footerText: `💪 ${tenant.name}`,
        buttons: [
          { id: '/saldo', title: 'Ver billetera 💰' },
          { id: 'club_info:membresia', title: 'Ver membresía 📅' },
        ],
      },
      `🎟️ *PASES DE AMIGO (${activePasses.length})*\n\n${passesBody}`
    )
    return { status: 'passes_sent', payload: { count: activePasses.length } }
  }

  // CONSULTA AUTÓNOMA DE SALDO Y MENSUALIDAD
  const isBalanceQuery = [
    '/saldo',
    'saldo',
    'mi saldo',
    'cuanto tengo',
    'cuanto tengo en mi wallet',
    'billetera',
    'mi billetera',
    'wallet',
    'monedero',
    'puntos',
    'cashback',
    'mensualidad',
    'mi mensualidad',
    'vencimiento',
    'cuando vence',
    'mi cuota',
    'cuota',
  ].includes(lowerText)

  if (isBalanceQuery) {
    const expiry = customer.membershipExpiry ? new Date(customer.membershipExpiry) : null
    const now = new Date()
    const activePassesCount = await prisma.friendPass.count({
      where: {
        tenantId: tenant.id,
        sponsorId: customer.id,
        status: 'ACTIVE',
        expiresAt: { gt: now },
      },
    })

    let statusLine = '• Membresía: *Sin plan activo*'
    if (expiry) {
      const expDateStr = expiry.toLocaleDateString('es-EC', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
      const daysExpiryRemaining = Math.ceil((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
      statusLine =
        daysExpiryRemaining > 0
          ? `• Membresía: *Activa* ✅ (hasta ${expDateStr})`
          : `• Membresía: *Finalizada* (${expDateStr}) ⚠️`
    }

    const compactBody =
      `👤 *${customer.name}*\n` +
      `💵 Saldo disponible: *$${currentBalance.toFixed(2)} USD*\n` +
      `${statusLine}\n` +
      `🎟️ Pases de amigo: *${activePassesCount} activo(s)*`

    const msg = `💰 *TU BILLETERA DIGITAL - ${tenant.name.toUpperCase()}*\n\n${compactBody}\n\n_Canjea hasta el 100% en recepción._`

    await deliverInteractiveOrText(
      messenger,
      {
        type: 'button',
        headerText: '💰 Tu Billetera Digital',
        bodyText: compactBody,
        footerText: `Canjea hasta 100% en ${tenant.name}`,
        buttons: [
          { id: 'club_info:membresia', title: 'Ver membresía 📅' },
          { id: 'club_info:pases', title: `Mis pases (${activePassesCount}) 🎟️` },
        ],
      },
      msg
    )
    return { status: 'balance_sent', payload: { balance: currentBalance } }
  }

  // INTERACTIVIDAD PASO A: SELECCIÓN DE SEDE
  const pendingBranchSelection = await prisma.qrToken.findFirst({
    where: {
      tenantId: tenant.id,
      type: 'BRANCH_SELECTION',
      token: { startsWith: `BRANCH_SEL_${phone}|` },
      expiresAt: { gt: new Date() },
    },
  })

  if (pendingBranchSelection && /^\d+$/.test(rawText)) {
    const branches = await prisma.branch.findMany({
      where: { tenantId: tenant.id, isActive: true },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
    })

    const branchIdx = parseInt(rawText, 10) - 1
    if (branchIdx >= 0 && branchIdx < branches.length) {
      const chosenBranch = branches[branchIdx]
      const originalAction = pendingBranchSelection.token.split('|ACTION:')[1] || 'MEM'

      await prisma.qrToken.deleteMany({
        where: { tenantId: tenant.id, token: { startsWith: `BRANCH_SEL_${phone}|` } },
      })

      return dispatchBranchFlow(
        tenant,
        customer,
        phone,
        messenger,
        chosenBranch,
        originalAction,
        currentBalance
      )
    }

    await messenger.sendText(
      `⚠️ Número de sede inválido. Por favor responde con un número del 1 al ${branches.length}.`
    )
    return { status: 'invalid_branch_index' }
  }

  // INTERACTIVIDAD PASO B: CALIFICACIÓN DE COACHES
  const pendingCoachSelection = await prisma.qrToken.findFirst({
    where: {
      tenantId: tenant.id,
      type: 'EVAL_SELECT_COACH',
      token: { startsWith: `EVAL_COACH_SEL_${phone}` },
      expiresAt: { gt: new Date() },
    },
  })

  if (pendingCoachSelection && /^\d+$/.test(rawText)) {
    const parts = pendingCoachSelection.token.split('|')
    const branchPart = parts.find((p) => p.startsWith('BRANCH:'))
    const branchIdInToken = branchPart ? branchPart.replace('BRANCH:', '') || null : null
    const whereCoaches: { tenantId: string; isActive: boolean; branchId?: string } = {
      tenantId: tenant.id,
      isActive: true,
    }
    if (branchIdInToken) {
      whereCoaches.branchId = branchIdInToken
    }

    const coaches = await prisma.staff.findMany({
      where: whereCoaches,
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    })

    const index = parseInt(rawText, 10) - 1
    if (index >= 0 && index < coaches.length) {
      const chosenCoach = coaches[index]
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
      const recentEval = isTestPhone
        ? null
        : await prisma.evaluation.findFirst({
            where: {
              tenantId: tenant.id,
              customerId: customer.id,
              staffId: chosenCoach.id,
              createdAt: { gt: sevenDaysAgo },
            },
          })

      if (recentEval) {
        await prisma.qrToken.deleteMany({
          where: { tenantId: tenant.id, token: { startsWith: `EVAL_COACH_SEL_${phone}` } },
        })
        await messenger.sendText(
          `⏳ *Límite de Evaluación Alcanzado*\n\nHola ${customer.name}, ya calificaste a *${chosenCoach.name}* en los últimos 7 días. Se permite una calificación por colaborador por semana.\n\n¡Gracias por tu apoyo continuo! 💪`
        )
        return { status: 'rate_limited' }
      }

      await prisma.qrToken.deleteMany({
        where: {
          tenantId: tenant.id,
          OR: [
            { token: { startsWith: `EVAL_COACH_SEL_${phone}` } },
            { token: { startsWith: `EVAL_STARS_${phone}` } },
          ],
        },
      })

      const starsToken = `EVAL_STARS_${phone}|COACH:${chosenCoach.id}|BRANCH:${branchIdInToken || ''}|${Date.now()}`
      await prisma.qrToken.create({
        data: {
          tenantId: tenant.id,
          type: 'EVAL_WAITING_STARS',
          token: starsToken,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      })

      const puestoLabel = ROLE_LABELS[chosenCoach.role] || chosenCoach.role || 'Personal'
      const msg = `⭐ *CALIFICANDO A ${chosenCoach.name.toUpperCase()} (${puestoLabel.toUpperCase()})*\n\n¿Cuántas estrellas le das a su atención y servicio de hoy?\n\nResponde únicamente con un número del *1 al 5*:\n\n⭐ 1 = Muy insatisfecho\n⭐⭐ 2 = Regular\n⭐⭐⭐ 3 = Bueno\n⭐⭐⭐⭐ 4 = Muy bueno\n⭐⭐⭐⭐⭐ 5 = ¡Excelente!`

      if (chosenCoach.avatarUrl) {
        let mediaUrl = chosenCoach.avatarUrl.trim()
        if (mediaUrl.startsWith('/')) {
          const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://app.titanusfitness.com'
          mediaUrl = `${baseUrl.replace(/\/$/, '')}${mediaUrl}`
        }
        await messenger.sendMedia(
          mediaUrl,
          messenger.sendInteractive
            ? `⭐ Calificando a *${chosenCoach.name}* (${puestoLabel})`
            : msg
        )
        if (messenger.sendInteractive) {
          await messenger.sendInteractive(
            {
              type: 'list',
              headerText: `${chosenCoach.name}`,
              bodyText: `¿Cuántas estrellas le das a su atención y servicio de hoy?`,
              buttonLabel: 'Calificar ⭐',
              sectionTitle: 'Elige tu calificación',
              rows: [
                { id: 'club_choice:5', title: '⭐⭐⭐⭐⭐ 5 Estrellas', description: '¡Excelente!' },
                { id: 'club_choice:4', title: '⭐⭐⭐⭐ 4 Estrellas', description: 'Muy bueno' },
                { id: 'club_choice:3', title: '⭐⭐⭐ 3 Estrellas', description: 'Bueno' },
                { id: 'club_choice:2', title: '⭐⭐ 2 Estrellas', description: 'Regular' },
                { id: 'club_choice:1', title: '⭐ 1 Estrella', description: 'Muy insatisfecho' },
              ],
            },
            msg
          )
        }
      } else {
        await deliverInteractiveOrText(
          messenger,
          {
            type: 'list',
            headerText: `${chosenCoach.name} (${puestoLabel})`,
            bodyText: '¿Cuántas estrellas le das a su atención y servicio de hoy?',
            buttonLabel: 'Calificar ⭐',
            sectionTitle: 'Elige tu calificación',
            rows: [
              { id: 'club_choice:5', title: '⭐⭐⭐⭐⭐ 5 Estrellas', description: '¡Excelente!' },
              { id: 'club_choice:4', title: '⭐⭐⭐⭐ 4 Estrellas', description: 'Muy bueno' },
              { id: 'club_choice:3', title: '⭐⭐⭐ 3 Estrellas', description: 'Bueno' },
              { id: 'club_choice:2', title: '⭐⭐ 2 Estrellas', description: 'Regular' },
              { id: 'club_choice:1', title: '⭐ 1 Estrella', description: 'Muy insatisfecho' },
            ],
          },
          msg
        )
      }
      return { status: 'waiting_stars', payload: { coach: chosenCoach.name } }
    }
  }

  // INTERACTIVIDAD PASO C: ASIGNACIÓN DE ESTRELLAS
  const pendingStars = await prisma.qrToken.findFirst({
    where: {
      tenantId: tenant.id,
      type: 'EVAL_WAITING_STARS',
      token: { startsWith: `EVAL_STARS_${phone}` },
      expiresAt: { gt: new Date() },
    },
  })

  if (pendingStars && /^[1-5]$/.test(rawText)) {
    const stars = parseInt(rawText, 10)
    const parts = pendingStars.token.split('|')
    const coachPart = parts.find((p) => p.startsWith('COACH:'))
    const coachId = coachPart ? coachPart.replace('COACH:', '') : ''

    if (coachId) {
      const createdEval = await prisma.evaluation.create({
        data: {
          tenantId: tenant.id,
          customerId: customer.id,
          staffId: coachId,
          stars,
        },
      })

      await prisma.qrToken.deleteMany({
        where: { tenantId: tenant.id, token: { startsWith: `EVAL_STARS_${phone}` } },
      })

      if (stars === 5) {
        const googleUrl = tenant.googleReviewUrl || 'https://maps.google.com'
        const fallback = `🎉 *¡Muchas gracias por tus 5 estrellas!*\n\nTu valoración nos impulsa a seguir dándolo todo.\n\n⭐ ¿Nos ayudarías compartiendo tu reseña en Google? Solo te tomará 10 segundos:\n👉 ${googleUrl}\n\n¡Te esperamos en tu próxima rutina! 💪🔥`
        await deliverInteractiveOrText(
          messenger,
          {
            type: 'cta_url',
            headerText: '🎉 ¡Gracias por tus 5 estrellas!',
            bodyText:
              'Tu valoración nos impulsa a seguir dándolo todo. ¿Nos ayudas dejando tu reseña en Google? Solo toma 10 segundos.',
            footerText: tenant.name,
            displayText: 'Dejar reseña ⭐',
            url: googleUrl,
          },
          fallback
        )
        return { status: 'evaluation_5_stars_completed' }
      }

      await prisma.qrToken.deleteMany({
        where: { tenantId: tenant.id, token: { startsWith: `EVAL_COMMENT_${phone}` } },
      })
      await prisma.qrToken.create({
        data: {
          tenantId: tenant.id,
          type: 'EVAL_WAITING_COMMENT',
          token: `EVAL_COMMENT_${phone}|EVAL:${createdEval.id}|${Date.now()}`,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      })

      await messenger.sendText(
        `🙏 *Gracias por tus ${stars} estrellas.*\n\nQueremos que tu experiencia en el club sea siempre de 5 estrellas. ¿Qué podríamos mejorar o qué sucedió con el servicio recibido?\n\n_Escribe tu comentario en el siguiente mensaje (o responde "No" si prefieres no comentar):_`
      )
      return { status: 'waiting_feedback_comment' }
    }
  }

  // INTERACTIVIDAD PASO D: COMENTARIO DE FEEDBACK (1-4 ESTRELLAS)
  const pendingComment = await prisma.qrToken.findFirst({
    where: {
      tenantId: tenant.id,
      type: 'EVAL_WAITING_COMMENT',
      token: { startsWith: `EVAL_COMMENT_${phone}` },
      expiresAt: { gt: new Date() },
    },
  })

  if (pendingComment && rawText.trim().length > 0) {
    const parts = pendingComment.token.split('|')
    const evalPart = parts.find((p) => p.startsWith('EVAL:'))
    const evalId = evalPart ? evalPart.replace('EVAL:', '') : ''
    if (evalId) {
      await prisma.evaluation.update({
        where: { id: evalId },
        data: { comment: rawText.trim() },
      })
    }

    await prisma.qrToken.deleteMany({
      where: { tenantId: tenant.id, token: { startsWith: `EVAL_COMMENT_${phone}` } },
    })

    await messenger.sendText(
      `✅ *Comentario recibido.*\n\nMuchas gracias, ${customer.name}. Tu mensaje ha sido registrado internamente para la gerencia de *${tenant.name}*. Nos ayuda a mejorar el servicio día a día. 💪`
    )
    return { status: 'comment_recorded', payload: { evalId } }
  }

  // INTERACTIVIDAD PASO E: SELECCIÓN DE PLAN DE MENSUALIDAD
  const pendingPlanSelection = await prisma.qrToken.findFirst({
    where: {
      tenantId: tenant.id,
      type: 'PLAN_SELECTION',
      token: { startsWith: `PLAN_SEL_${phone}` },
      expiresAt: { gt: new Date() },
    },
  })

  if (pendingPlanSelection && /^\d+$/.test(rawText)) {
    const branchIdInToken = pendingPlanSelection.token.split('|BRANCH:')[1] || null
    const index = parseInt(rawText, 10) - 1

    const allPlans = await prisma.membershipPlan.findMany({
      where: { tenantId: tenant.id, isActive: true },
      orderBy: { price: 'asc' },
    })

    const plans = branchIdInToken
      ? allPlans.filter((p) => {
          if (!p.branchId) return true
          const ids = p.branchId.split(',').map((s) => s.trim())
          return ids.includes(branchIdInToken)
        })
      : allPlans

    if (index >= 0 && index < plans.length) {
      const chosenPlan = plans[index]
      const amount = Number(chosenPlan.price)
      const cashbackAmt =
        chosenPlan.cashbackAmount !== undefined && chosenPlan.cashbackAmount !== null
          ? Number(chosenPlan.cashbackAmount)
          : parseFloat(((amount * Number(tenant.referralCommPct || 0)) / 100).toFixed(2))

      await prisma.qrToken.deleteMany({
        where: { tenantId: tenant.id, token: { startsWith: `PLAN_SEL_${phone}` } },
      })

      await prisma.payment.create({
        data: {
          tenantId: tenant.id,
          branchId: branchIdInToken,
          customerId: customer.id,
          type: 'MEMBERSHIP',
          amount,
          cashbackPct: 0,
          cashbackAmt,
          status: 'PENDING',
          description: chosenPlan.name,
        },
      })

      await messenger.sendText(
        `✅ *Plan Seleccionado: ${chosenPlan.name}*\n\n💵 Monto a pagar en caja: *$${amount.toFixed(2)} USD*\n\n🔔 *Acércate a recepción para cancelar.* Una vez que el staff apruebe tu pago en el monitor, tu membresía quedará registrada. 💪`
      )
      return { status: 'plan_payment_queued', payload: { plan: chosenPlan.name } }
    }
  }

  // ENTRADA DE COMANDOS QR: MEM, RET, EVAL
  if (rawText.trim().length > 80) {
    return { status: 'not_club_command' }
  }

  const qrPattern =
    /^(?:hola[,.]?\s+mi\s+c[oó]digo\s+es\s+)?(MEM-[A-Z0-9-]+|RET-[A-Z0-9-]+|EVAL-[A-Z0-9-]+|MEM|RET|EVAL)$/i
  const strictMatch = rawText.trim().match(qrPattern)
  const tokenExtracted = strictMatch ? strictMatch[1].toUpperCase() : null

  if (!tokenExtracted) {
    return { status: 'not_club_command' }
  }

  const isPermanentBareCommand =
    tokenExtracted === 'MEM' || tokenExtracted === 'RET' || tokenExtracted === 'EVAL'

  if (!isPermanentBareCommand) {
    const validQr = await prisma.qrToken.findFirst({
      where: { tenantId: tenant.id, token: tokenExtracted },
    })

    if (validQr) {
      await prisma.qrToken.delete({ where: { id: validQr.id } })
    } else {
      await messenger.sendText(
        `⚠️ *Código QR ya utilizado o expirado*\n\nEste código ya fue procesado con éxito o su tiempo expiró. Por favor vuelve a escanear el cartel en la recepción del gimnasio.`
      )
      return { status: 'qr_expired_or_invalid' }
    }
  }

  await prisma.qrToken.deleteMany({
    where: {
      tenantId: tenant.id,
      OR: [
        { token: { startsWith: `NAME_${phone}|` } },
        { token: { startsWith: `CEDULA_${phone}|` } },
        { token: { startsWith: `BRANCH_SEL_${phone}|` } },
        { token: { startsWith: `EVAL_COACH_SEL_${phone}` } },
        { token: { startsWith: `EVAL_STARS_${phone}` } },
        { token: { startsWith: `EVAL_COMMENT_${phone}` } },
        { token: { startsWith: `PLAN_SEL_${phone}` } },
      ],
    },
  })

  let actionType = 'MEM'
  if (tokenExtracted.startsWith('EVAL')) actionType = 'EVAL'
  else if (tokenExtracted.startsWith('RET')) actionType = 'RET'

  if (!hasRealName || !hasCedula) {
    await prisma.qrToken.deleteMany({
      where: {
        tenantId: tenant.id,
        OR: [
          { token: { startsWith: `NAME_${phone}|` } },
          { token: { startsWith: `CEDULA_${phone}|` } },
        ],
      },
    })

    if (!hasRealName) {
      await prisma.qrToken.create({
        data: {
          tenantId: tenant.id,
          type: 'AWAITING_NAME',
          token: `NAME_${phone}|ACTION:${actionType}|TOKEN:${tokenExtracted}`,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      })
      await messenger.sendText(
        `👋 *¡Bienvenido/a a ${tenant.name}!*\n\nPara registrarte en nuestro sistema de beneficios y cashback, necesitamos tu nombre completo.\n\n📝 Por favor escribe tu *nombre y apellido*:\n_(Ejemplo: Ana García)_`
      )
      return { status: 'awaiting_name' }
    }

    await prisma.qrToken.create({
      data: {
        tenantId: tenant.id,
        type: 'AWAITING_CEDULA',
        token: `CEDULA_${phone}|ACTION:${actionType}|TOKEN:${tokenExtracted}`,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })
    await messenger.sendText(
      `Hola *${customer.name}*! Para completar tu registro, escribe tu *número de cédula* (10 dígitos):\n_(Ejemplo: 1712345678)_`
    )
    return { status: 'awaiting_cedula' }
  }

  const branches = await prisma.branch.findMany({
    where: { tenantId: tenant.id, isActive: true },
    orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
  })

  const explicitBranch =
    branches.find((b) => tokenExtracted.includes(`-${b.code}`) || tokenExtracted.endsWith(b.code)) ??
    null

  if (explicitBranch) {
    return dispatchBranchFlow(
      tenant,
      customer,
      phone,
      messenger,
      explicitBranch,
      actionType,
      currentBalance
    )
  }

  if (branches.length <= 1) {
    return dispatchBranchFlow(
      tenant,
      customer,
      phone,
      messenger,
      branches[0] || null,
      actionType,
      currentBalance
    )
  }

  await promptBranchSelection(
    tenant.id,
    phone,
    customer.name,
    branches,
    actionType,
    messenger,
    true
  )
  return { status: 'branch_selection_prompted' }
}
