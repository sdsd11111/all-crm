import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { sendWhatsAppMessage, sendWhatsAppMedia } from '@/lib/evolution'
import { registerOutgoingHumanMessage, routeIncomingMessageToChatbot } from '@/lib/chatbot/ingress'
import { isValidCedula, normalizeCedula } from '@/lib/cedula'

export async function POST(req: Request) {
  try {
    const body = await req.json()
    const { event, data } = body

    if (event !== 'messages.upsert' && event !== 'MESSAGES_UPSERT') {
      return NextResponse.json({ status: 'ignored' })
    }

    const message = data?.message || data?.key ? data : null
    if (!message) {
      return NextResponse.json({ status: 'ignored' })
    }

    const remoteJid = message.key?.remoteJid || ''
    if (remoteJid.includes('@g.us')) {
      return NextResponse.json({ status: 'ignored_group' })
    }

    // 1. Identificar Tenant por la instancia de Evolution API
    const instanceName =
      body.instance ||
      body.instanceName ||
      data?.instance ||
      data?.instanceName ||
      null

    // Si escribe una persona desde el WhatsApp del gimnasio, el bot le cede el control 1 hora.
    if (message.key?.fromMe) {
      try {
        const messageId =
          typeof message.key?.id === 'string' && message.key.id.trim() ? message.key.id.trim() : null
        await registerOutgoingHumanMessage({ instanceName, remoteJid, messageId })
      } catch (error) {
        console.error('No se pudo registrar toma de control humana:', error)
      }
      return NextResponse.json({ status: 'ignored_from_me' })
    }

    const phone = remoteJid.replace('@s.whatsapp.net', '').replace(/[^0-9]/g, '')
    // Número de pruebas / desarrollo sin restricciones de antispam o cooldown
    const isTestPhone = phone.endsWith('983776219') || phone === '593983776219'
    const rawText = (
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      ''
    ).trim()
    const lowerText = rawText.toLowerCase()

    let tenant = null
    if (instanceName) {
      tenant = await prisma.tenant.findFirst({
        where: { evolutionInstanceName: instanceName },
      })
    }

    // Fallback retrocompatible para Titanus Gym
    if (!tenant) {
      tenant = await prisma.tenant.findUnique({
        where: { slug: 'titanus-gym' },
      })
    }

    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no configurado' }, { status: 400 })
    }

    const evoInstance = tenant.evolutionInstanceName || 'gym_bot'

    // Punto de decisión del chatbot ANTES de crear cliente o billetera.
    // Si el módulo no está activado para esta empresa/instancia, continúa Club sin cambios.
    const chatbotMessageId =
      typeof message.key?.id === 'string' && message.key.id.trim() ? message.key.id.trim() : null
    const senderName =
      typeof data?.pushName === 'string'
        ? data.pushName
        : typeof message.pushName === 'string'
          ? message.pushName
          : null
    const audioNode = message.message?.audio || message.message?.audioMessage
    const isAudio = Boolean(audioNode)
    const audioMimeType = typeof audioNode?.mimetype === 'string' ? audioNode.mimetype : null
    const hasMedia = Boolean(
      audioNode ||
      message.message?.image ||
      message.message?.video ||
      message.message?.document ||
      message.message?.sticker ||
      message.message?.ptv ||
      message.message?.location ||
      message.message?.contacts
    )
    try {
      const chatbotRouting = await routeIncomingMessageToChatbot({
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        instanceName,
        phone,
        remoteJid,
        messageId: chatbotMessageId,
        text: rawText,
        hasMedia,
        isAudio,
        audioMimeType,
        senderName,
      })
      if (chatbotRouting.stop) {
        return NextResponse.json({ status: chatbotRouting.status || 'chatbot_handled' })
      }
    } catch (error) {
      console.error('Error en enrutamiento de chatbot; continúa Club:', error)
    }

    // 2. Obtener o registrar cliente en este tenant
    let customer = await prisma.customer.findFirst({
      where: { tenantId: tenant.id, phone },
      include: { wallets: { where: { tenantId: tenant.id } } },
    })

    // Si es cliente nuevo, lo creamos inicialmente con un marcador "Socio Titanus Gym"
    // para saber explícitamente que AÚN NO ha proporcionado su nombre y apellido reales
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

    // -------------------------------------------------------------
    // PASO 0: CAPTURA DE NOMBRE (primera vez o nombre no confiable)
    // Si el cliente no tiene nombre real registrado, se le pide antes
    // de continuar con cualquier flujo.
    // -------------------------------------------------------------
    const hasRealName = customer.name &&
      !customer.name.startsWith('Socio ') &&
      customer.name.trim().length > 2
    const hasCedula = Boolean(customer.cedula && isValidCedula(customer.cedula))

    // Verificar si está esperando que responda su nombre
    // Verificar si está esperando cédula (después del nombre o antes de continuar un QR)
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
        await sendWhatsAppMessage(
          phone,
          `❌ La cédula debe tener *10 dígitos*.\n\nPor favor escríbela de nuevo (solo números). Ejemplo: _1712345678_`,
          evoInstance
        )
        return NextResponse.json({ status: 'invalid_cedula' })
      }

      const duplicateCedula = await prisma.customer.findFirst({
        where: { tenantId: tenant.id, cedula, NOT: { id: customer.id } },
        select: { id: true },
      })
      if (duplicateCedula) {
        await prisma.qrToken.deleteMany({
          where: { tenantId: tenant.id, token: { startsWith: `CEDULA_${phone}|` } },
        })
        await sendWhatsAppMessage(
          phone,
          `⚠️ Esa cédula ya está registrada en nuestro sistema con otro número.\n\nPor favor consulta en recepción para ayudarte.`,
          evoInstance
        )
        return NextResponse.json({ status: 'cedula_duplicate' })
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

      await sendWhatsAppMessage(
        phone,
        `✅ *Cédula registrada:* ${cedula}\n\nAhora continuemos con tu solicitud...`,
        evoInstance
      )

      return await continuePendingQrFlow(
        tenant,
        customer,
        phone,
        evoInstance,
        pendingAction,
        pendingToken,
        currentBalance
      )
    }

    const pendingNameCapture = await prisma.qrToken.findFirst({
      where: {
        tenantId: tenant.id,
        type: 'AWAITING_NAME',
        token: { startsWith: `NAME_${phone}|` },
        expiresAt: { gt: new Date() },
      },
    })

    if (pendingNameCapture) {
      // El cliente responde con su nombre
      const nameInput = rawText.trim()
      if (nameInput.length >= 2 && !/^\d+$/.test(nameInput)) {
        // Guardar nombre en BD
        await prisma.customer.update({
          where: { id: customer.id },
          data: { name: nameInput },
        })
        customer.name = nameInput

        // Recuperar el flujo original que estaba pendiente
        // El token se guarda como: NAME_${phone}|ACTION:${actionType}|TOKEN:${tokenExtracted}
        const actionMatch = pendingNameCapture.token.match(/\|ACTION:([^|]+)/)
        const tokenMatch = pendingNameCapture.token.match(/\|TOKEN:([^|]+)/)
        const pendingAction = actionMatch ? actionMatch[1] : 'MEM'
        const pendingToken = tokenMatch ? tokenMatch[1] : ''

        // Limpiar el token de captura de nombre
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
          await sendWhatsAppMessage(
            phone,
            `✅ *¡Perfecto, ${nameInput}!* Tu nombre quedó registrado.\n\nPara completar tu registro, escribe tu *número de cédula* (10 dígitos):\n_(Ejemplo: 1712345678)_`,
            evoInstance
          )
          return NextResponse.json({ status: 'awaiting_cedula_after_name' })
        }

        await sendWhatsAppMessage(
          phone,
          `✅ *¡Perfecto, ${nameInput}!* Tu nombre quedó registrado en nuestro sistema. 🎉\n\nAhora continuemos con tu solicitud...`,
          evoInstance
        )

        return await continuePendingQrFlow(
          tenant,
          customer,
          phone,
          evoInstance,
          pendingAction,
          pendingToken,
          currentBalance
        )
      } else {
        // Nombre muy corto, pedir de nuevo
        await sendWhatsAppMessage(
          phone,
          `Por favor escribe tu *nombre y apellido completo* para registrarte. Ejemplo: _Ana García_`,
          evoInstance
        )
        return NextResponse.json({ status: 'name_too_short' })
      }
    }

    // -------------------------------------------------------------
    // CONSULTA AUTÓNOMA DE SALDO Y MENSUALIDAD: /saldo, saldo, mensualidad, etc.
    // -------------------------------------------------------------
    const isBalanceQuery = [
      '/saldo', 'saldo', 'mi saldo', 'cuanto tengo', 'cuanto tengo en mi wallet',
      'billetera', 'mi billetera', 'wallet', 'monedero', 'puntos', 'cashback',
      'mensualidad', 'mi mensualidad', 'vencimiento', 'cuando vence', 'mi cuota', 'cuota'
    ].includes(lowerText)

    if (isBalanceQuery) {
      const expiry = customer.membershipExpiry ? new Date(customer.membershipExpiry) : null
      const now = new Date()

      let membershipSection = ''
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

        const diffExpiryMs = expiry.getTime() - now.getTime()
        const daysExpiryRemaining = Math.ceil(diffExpiryMs / (1000 * 60 * 60 * 24))

        const diffCbMs = cashbackDeadline.getTime() - now.getTime()
        const daysCbRemaining = Math.ceil(diffCbMs / (1000 * 60 * 60 * 24))

        if (daysExpiryRemaining > 0) {
          membershipSection = `\n\n📅 *ESTADO DE TU MENSUALIDAD:*\n` +
            `• Estado: *Activa* ✅\n` +
            `• Fin de Mensualidad: *${expDateStr}* (${daysExpiryRemaining} días restantes)\n` +
            `• Vigencia de tu Cashback: *${cbDateStr}* _(Tienes hasta 30 días después de que finalice tu mensualidad para usarlo)_`
        } else if (daysCbRemaining > 0) {
          membershipSection = `\n\n📅 *ESTADO DE TU MENSUALIDAD:*\n` +
            `• Estado: *Finalizada el ${expDateStr}* ⚠️\n` +
            `• ⏳ *Período de gracia:* Te quedan *${daysCbRemaining} días* (hasta el *${cbDateStr}*) para renovar y no perder tu saldo de cashback.`
        } else {
          membershipSection = `\n\n📅 *ESTADO DE TU MENSUALIDAD:*\n` +
            `• Estado: *Inactiva* (Finalizó el ${expDateStr})\n` +
            `• Tu período de gracia de cashback ha expirado. Renueva tu mensualidad en caja para reactivar beneficios.`
        }
      } else {
        membershipSection = `\n\n📅 *ESTADO DE TU MENSUALIDAD:*\n` +
          `• No registras una mensualidad activa en este momento.`
      }

      const msg = `💰 *TU BILLETERA DIGITAL - ${tenant.name.toUpperCase()}*\n\nHola *${customer.name}*!\n\n💵 Saldo disponible: *$${currentBalance.toFixed(2)} USD*${membershipSection}\n\n🔥 Puedes canjear hasta el *100%* de este saldo en tu próxima mensualidad, batidos o suplementos en recepción.\n\n_Para canjear, solicítalo al staff en el mostrador._`
      await sendWhatsAppMessage(phone, msg, evoInstance)
      return NextResponse.json({ status: 'balance_sent', balance: currentBalance })
    }

    // -------------------------------------------------------------
    // INTERACTIVIDAD PASO A: SELECCIÓN DE SUCURSAL / SEDE (MULTI-SEDE)
    // -------------------------------------------------------------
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

      const branchIdx = parseInt(rawText) - 1
      if (branchIdx >= 0 && branchIdx < branches.length) {
        const chosenBranch = branches[branchIdx]
        const originalAction = pendingBranchSelection.token.split('|ACTION:')[1] || 'MEM'

        // Borrar sesión de selección de sede
        await prisma.qrToken.deleteMany({
          where: { tenantId: tenant.id, token: { startsWith: `BRANCH_SEL_${phone}|` } },
        })

        // Continuar hacia el flujo solicitado con la sede ya elegida
        return await dispatchBranchFlow(tenant, customer, phone, evoInstance, chosenBranch, originalAction, currentBalance)
      } else {
        await sendWhatsAppMessage(
          phone,
          `⚠️ Número de sede inválido. Por favor responde con un número del 1 al ${branches.length}.`,
          evoInstance
        )
        return NextResponse.json({ status: 'invalid_branch_index' })
      }
    }

    // -------------------------------------------------------------
    // INTERACTIVIDAD PASO B: CALIFICACIÓN DE COACHES (SELECCIÓN DE COACH)
    // -------------------------------------------------------------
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
      const whereCoaches: any = { tenantId: tenant.id, isActive: true }
      if (branchIdInToken) {
        whereCoaches.branchId = branchIdInToken
      }

      const coaches = await prisma.staff.findMany({
        where: whereCoaches,
        orderBy: [{ role: 'asc' }, { name: 'asc' }],
      })

      const index = parseInt(rawText) - 1
      if (index >= 0 && index < coaches.length) {
        const chosenCoach = coaches[index]

        // Restricción antispam: 1 calificación al mismo coach cada 7 días (excepto teléfono de prueba)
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
          await sendWhatsAppMessage(
            phone,
            `⏳ *Límite de Evaluación Alcanzado*\n\nHola ${customer.name}, ya calificaste a *${chosenCoach.name}* en los últimos 7 días. Se permite una calificación por colaborador por semana.\n\n¡Gracias por tu apoyo continuo! 💪`,
            evoInstance
          )
          return NextResponse.json({ status: 'rate_limited' })
        }

        // Limpiar tokens previos de selección y de estrellas pendientes para este usuario
        await prisma.qrToken.deleteMany({
          where: {
            tenantId: tenant.id,
            OR: [
              { token: { startsWith: `EVAL_COACH_SEL_${phone}` } },
              { token: { startsWith: `EVAL_STARS_${phone}` } },
            ],
          },
        })

        // Guardar sesión esperando estrellas (con sufijo aleatorio para evitar colisión de unique constraint)
        const starsToken = `EVAL_STARS_${phone}|COACH:${chosenCoach.id}|BRANCH:${branchIdInToken || ''}|${Date.now()}`
        await prisma.qrToken.create({
          data: {
            tenantId: tenant.id,
            type: 'EVAL_WAITING_STARS',
            token: starsToken,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          },
        })

        const roleLabels: Record<string, string> = {
          RECEPCION: 'Recepción',
          ENTRENADOR: 'Entrenador',
          TRAINER: 'Entrenador',
          LIMPIEZA: 'Limpieza',
          GERENCIA: 'Gerencia',
          MANAGER: 'Gerencia',
        }
        const puestoLabel = roleLabels[chosenCoach.role] || chosenCoach.role || 'Personal'

        const msg = `⭐ *CALIFICANDO A ${chosenCoach.name.toUpperCase()} (${puestoLabel.toUpperCase()})*\n\n¿Cuántas estrellas le das a su atención y servicio de hoy?\n\nResponde únicamente con un número del *1 al 5*:\n\n⭐ 1 = Muy insatisfecho\n⭐⭐ 2 = Regular\n⭐⭐⭐ 3 = Bueno\n⭐⭐⭐⭐ 4 = Muy bueno\n⭐⭐⭐⭐⭐ 5 = ¡Excelente!`
        
        // Si el colaborador tiene avatar registrado, lo enviamos con la imagen; de lo contrario texto
        if (chosenCoach.avatarUrl) {
          let mediaUrl = chosenCoach.avatarUrl.trim()
          if (mediaUrl.startsWith('/')) {
            const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://app.titanusfitness.com'
            mediaUrl = `${baseUrl.replace(/\/$/, '')}${mediaUrl}`
          }
          await sendWhatsAppMedia(phone, mediaUrl, msg, evoInstance)
        } else {
          await sendWhatsAppMessage(phone, msg, evoInstance)
        }
        return NextResponse.json({ status: 'waiting_stars', coach: chosenCoach.name })
      }
    }

    // -------------------------------------------------------------
    // INTERACTIVIDAD PASO C: CALIFICACIÓN - ASIGNACIÓN DE ESTRELLAS
    // -------------------------------------------------------------
    const pendingStars = await prisma.qrToken.findFirst({
      where: {
        tenantId: tenant.id,
        type: 'EVAL_WAITING_STARS',
        token: { startsWith: `EVAL_STARS_${phone}` },
        expiresAt: { gt: new Date() },
      },
    })

    if (pendingStars && /^[1-5]$/.test(rawText)) {
      const stars = parseInt(rawText)
      const parts = pendingStars.token.split('|')
      const coachPart = parts.find((p) => p.startsWith('COACH:'))
      const coachId = coachPart ? coachPart.replace('COACH:', '') : ''

      if (coachId) {
        let createdEvalId: string | null = null

        const createdEval = await prisma.evaluation.create({
          data: {
            tenantId: tenant.id,
            customerId: customer.id,
            staffId: coachId,
            stars,
          },
        })
        createdEvalId = createdEval.id

        await prisma.qrToken.deleteMany({
          where: { tenantId: tenant.id, token: { startsWith: `EVAL_STARS_${phone}` } },
        })

        if (stars === 5) {
          const googleUrl = tenant.googleReviewUrl || 'https://maps.google.com'
          await sendWhatsAppMessage(
            phone,
            `🎉 *¡Muchas gracias por tus 5 estrellas!*\n\nTu valoración nos impulsa a seguir dándolo todo.\n\n⭐ ¿Nos ayudarías compartiendo tu reseña en Google? Solo te tomará 10 segundos:\n👉 ${googleUrl}\n\n¡Te esperamos en tu próxima rutina! 💪🔥`,
            evoInstance
          )
          return NextResponse.json({ status: 'evaluation_5_stars_completed' })
        } else {
          if (createdEvalId) {
            await prisma.qrToken.deleteMany({
              where: { tenantId: tenant.id, token: { startsWith: `EVAL_COMMENT_${phone}` } },
            })
            await prisma.qrToken.create({
              data: {
                tenantId: tenant.id,
                type: 'EVAL_WAITING_COMMENT',
                token: `EVAL_COMMENT_${phone}|EVAL:${createdEvalId}|${Date.now()}`,
                expiresAt: new Date(Date.now() + 15 * 60 * 1000),
              },
            })
          }

          await sendWhatsAppMessage(
            phone,
            `🙏 *Gracias por tus ${stars} estrellas.*\n\nQueremos que tu experiencia en el club sea siempre de 5 estrellas. ¿Qué podríamos mejorar o qué sucedió con el servicio recibido?\n\n_Escribe tu comentario en el siguiente mensaje (o responde "No" si prefieres no comentar):_`,
            evoInstance
          )
          return NextResponse.json({ status: 'waiting_feedback_comment' })
        }
      }
    }

    // -------------------------------------------------------------
    // INTERACTIVIDAD PASO D: COMENTARIO DE FEEDBACK (1-4 ESTRELLAS)
    // -------------------------------------------------------------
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

      await sendWhatsAppMessage(
        phone,
        `✅ *Comentario recibido.*\n\nMuchas gracias, ${customer.name}. Tu mensaje ha sido registrado internamente para la gerencia de *${tenant.name}*. Nos ayuda a mejorar el servicio día a día. 💪`,
        evoInstance
      )
      return NextResponse.json({ status: 'comment_recorded', evalId })
    }

    // -------------------------------------------------------------
    // INTERACTIVIDAD PASO E: SELECCIÓN DE PLAN DE MENSUALIDAD (CON SUCURSAL)
    // -------------------------------------------------------------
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
      const index = parseInt(rawText) - 1

      // Filtrar planes de la sede correspondiente (acepta sedes múltiples separadas por coma o globales)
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
        // Usar cashback fijo en dólares definido en el plan
        const cashbackAmt = chosenPlan.cashbackAmount !== undefined && chosenPlan.cashbackAmount !== null
          ? Number(chosenPlan.cashbackAmount)
          : parseFloat(((amount * Number(tenant.referralCommPct || 0)) / 100).toFixed(2))

        await prisma.qrToken.deleteMany({
          where: { tenantId: tenant.id, token: { startsWith: `PLAN_SEL_${phone}` } },
        })

        // Crea pago con branchId asignado para que aparezca exclusivamente en la caja de esa sede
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

        await sendWhatsAppMessage(
          phone,
          `✅ *Plan Seleccionado: ${chosenPlan.name}*\n\n💵 Monto a pagar en caja: *$${amount.toFixed(2)} USD*\n🎁 Cashback que ganarás: *+$${cashbackAmt.toFixed(2)} USD*\n💰 Saldo actual en tu Monedero: *$${currentBalance.toFixed(2)} USD*\n\n🔔 *Acércate a recepción para cancelar.* Una vez que el staff apruebe tu pago en el monitor, tu saldo de cashback se acreditará automáticamente.`,
          evoInstance
        )
        return NextResponse.json({ status: 'plan_payment_queued', plan: chosenPlan.name })
      }
    }

    // -------------------------------------------------------------
    // ENTRADA DE COMANDOS QR: MEM, RET, EVAL (CON SUFIJO O GENÉRICOS)
    // FIX: solo activar si el mensaje completo ES el código QR, no si
    // el código aparece enterrado en un texto largo (ej: propuestas,
    // conversaciones normales que contengan "MEM" o "EVAL" como sílaba).
    // El redirect del QR genera: "Hola, mi código es MEM-SUR-7A9B" (~40 chars)
    // Límite máximo: 80 caracteres. Mensajes más largos se ignoran siempre.
    // -------------------------------------------------------------
    if (rawText.trim().length > 80) {
      return NextResponse.json({ status: 'not_club_command' })
    }

    // Extraer el token del mensaje (que debería ser casi todo el contenido)
    const qrPattern = /^(?:hola[,.]?\s+mi\s+c[oó]digo\s+es\s+)?(MEM-[A-Z0-9-]+|RET-[A-Z0-9-]+|EVAL-[A-Z0-9-]+|MEM|RET|EVAL)$/i
    const strictMatch = rawText.trim().match(qrPattern)
    const tokenExtracted = strictMatch ? strictMatch[1].toUpperCase() : null

    if (!tokenExtracted) {
      return NextResponse.json({ status: 'not_club_command' })
    }

    // -------------------------------------------------------------
    // CONSUMO ATÓMICO DEL TOKEN QR (SEGURIDAD ANTIFRAUDE & ANTISPAM)
    // -------------------------------------------------------------
    // Comandos directos permanentes o códigos generados:
    const isPermanentBareCommand = tokenExtracted === 'MEM' || tokenExtracted === 'RET' || tokenExtracted === 'EVAL'

    if (!isPermanentBareCommand) {
      // Buscar token activo en base de datos
      const validQr = await prisma.qrToken.findFirst({
        where: {
          tenantId: tenant.id,
          token: tokenExtracted,
        },
      })

      if (validQr) {
        // Quemar el token inmediatamente de la base de datos (Un solo uso garantizado)
        await prisma.qrToken.delete({ where: { id: validQr.id } })
      } else {
        // Si el código ya no está en BD (ya se quemó o expiró)
        await sendWhatsAppMessage(
          phone,
          `⚠️ *Código QR ya utilizado o expirado*\n\nEste código ya fue procesado con éxito o su tiempo expiró. Por favor vuelve a escanear el cartel en la recepción del gimnasio.`,
          evoInstance
        )
        return NextResponse.json({ status: 'qr_expired_or_invalid' })
      }
    }

    // Limpieza proactiva de cualquier flujo anterior pendiente del usuario
    // Si dejó un QR a medias (ej: seleccionando sede, coach o estrellas) y vuelve a escanear,
    // se resetean sus sesiones anteriores para iniciar fresco.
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

    // Determinar la acción base: EVAL, MEM o RET
    let actionType = 'MEM'
    if (tokenExtracted.startsWith('EVAL')) actionType = 'EVAL'
    else if (tokenExtracted.startsWith('RET')) actionType = 'RET'

    // -------------------------------------------------------------
    // INTERCEPTOR DE NOMBRE: si el cliente no tiene nombre real,
    // pausar el flujo y pedirle su nombre y apellido primero.
    // El flujo QR se guarda y se retoma automáticamente en cuanto
    // el cliente responde con su nombre.
    // -------------------------------------------------------------
    // INTERCEPTOR DE REGISTRO: nombre real y cédula antes de continuar con el QR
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
        await sendWhatsAppMessage(
          phone,
          `👋 *¡Bienvenido/a a ${tenant.name}!*\n\nPara registrarte en nuestro sistema de beneficios y cashback, necesitamos tu nombre completo.\n\n📝 Por favor escribe tu *nombre y apellido*:\n_(Ejemplo: Ana García)_`,
          evoInstance
        )
        return NextResponse.json({ status: 'awaiting_name' })
      }

      await prisma.qrToken.create({
        data: {
          tenantId: tenant.id,
          type: 'AWAITING_CEDULA',
          token: `CEDULA_${phone}|ACTION:${actionType}|TOKEN:${tokenExtracted}`,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      })
      await sendWhatsAppMessage(
        phone,
        `Hola *${customer.name}*! Para completar tu registro, escribe tu *número de cédula* (10 dígitos):\n_(Ejemplo: 1712345678)_`,
        evoInstance
      )
      return NextResponse.json({ status: 'awaiting_cedula' })
    }

    // Obtener las sucursales del gimnasio
    const branches = await prisma.branch.findMany({
      where: { tenantId: tenant.id, isActive: true },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
    })

    // Detectar si el QR ya trae la sede en su código (ej: EVAL-SUR, MEM-CENTRO, RET-UTPL)
    let explicitBranch: any = null
    for (const b of branches) {
      if (tokenExtracted.includes(`-${b.code}`) || tokenExtracted.endsWith(b.code)) {
        explicitBranch = b
        break
      }
    }

    // Si el QR ya indica la sede de forma explícita, va directo a esa sede
    if (explicitBranch) {
      return await dispatchBranchFlow(tenant, customer, phone, evoInstance, explicitBranch, actionType, currentBalance)
    }

    // Si el gimnasio solo tiene 1 sucursal, va directo a la única sede
    if (branches.length <= 1) {
      const singleBranch = branches[0] || null
      return await dispatchBranchFlow(tenant, customer, phone, evoInstance, singleBranch, actionType, currentBalance)
    }

    // Si el gimnasio tiene 2 o más sucursales y el QR es genérico (ej. "MEM", "EVAL", "RET"),
    // se le pregunta al cliente en qué sede se encuentra
    let branchMenu = `📍 *¿EN QUÉ SEDE TE ENCUENTRAS HOY?*\n\n`
    branchMenu += `Hola *${customer.name}*! Para atenderte en la recepción correcta, responde con el número de tu sede:\n\n`

    branches.forEach((b, idx) => {
      const crown = b.isMain ? ' 👑 (Matriz)' : ''
      branchMenu += `*${idx + 1}.* Sede ${b.name}${crown}\n`
    })

    branchMenu += `\n_Responde solo con el número (ej: *1* o *2*)._`

    await sendWhatsAppMessage(phone, branchMenu, evoInstance)

    // Guardar sesión esperando que responda la sede
    await prisma.qrToken.deleteMany({
      where: { tenantId: tenant.id, token: { startsWith: `BRANCH_SEL_${phone}|` } },
    })
    await prisma.qrToken.create({
      data: {
        tenantId: tenant.id,
        type: 'BRANCH_SELECTION',
        token: `BRANCH_SEL_${phone}|ACTION:${actionType}`,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })

    return NextResponse.json({ status: 'branch_selection_prompted' })
  } catch (error: any) {
    console.error('Error en Webhook Club WhatsApp:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// Función auxiliar para enrutar hacia el flujo de la sede escogida
// Continúa el flujo QR pendiente después de capturar nombre/cédula.
async function continuePendingQrFlow(
  tenant: any,
  customer: any,
  phone: string,
  evoInstance: string,
  pendingAction: string,
  pendingToken: string,
  currentBalance: number
) {
  const branches = await prisma.branch.findMany({
    where: { tenantId: tenant.id, isActive: true },
    orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
  })

  let explicitBranch: any = null
  for (const b of branches) {
    if (pendingToken.includes(`-${b.code}`) || pendingToken.endsWith(b.code)) {
      explicitBranch = b
      break
    }
  }

  if (explicitBranch) {
    return await dispatchBranchFlow(tenant, customer, phone, evoInstance, explicitBranch, pendingAction, currentBalance)
  }
  if (branches.length <= 1) {
    return await dispatchBranchFlow(tenant, customer, phone, evoInstance, branches[0] || null, pendingAction, currentBalance)
  }

  let branchMenu = `📍 *¿EN QUÉ SEDE TE ENCUENTRAS HOY?*\n\nResponde con el número de tu sede:\n\n`
  branches.forEach((b, idx) => {
    const crown = b.isMain ? ' 👑 (Matriz)' : ''
    branchMenu += `*${idx + 1}.* Sede ${b.name}${crown}\n`
  })
  branchMenu += `\n_Responde solo con el número (ej: *1* o *2*)._`
  await sendWhatsAppMessage(phone, branchMenu, evoInstance)

  await prisma.qrToken.deleteMany({
    where: { tenantId: tenant.id, token: { startsWith: `BRANCH_SEL_${phone}|` } },
  })
  await prisma.qrToken.create({
    data: {
      tenantId: tenant.id,
      type: 'BRANCH_SELECTION',
      token: `BRANCH_SEL_${phone}|ACTION:${pendingAction}`,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
  })
  return NextResponse.json({ status: 'name_captured_branch_prompted' })
}

async function dispatchBranchFlow(
  tenant: any,
  customer: any,
  phone: string,
  evoInstance: string,
  branch: any | null,
  actionType: string,
  currentBalance: number
) {
  const branchId = branch?.id || null
  const branchName = branch?.name || 'Centro'

  // FLUJO 1: CALIFICAR PERSONAL DEL CLUB (EVAL)
  if (actionType === 'EVAL') {
    const whereCoaches: any = { tenantId: tenant.id, isActive: true }
    if (branchId) {
      whereCoaches.branchId = branchId
    }

    const staffList = await prisma.staff.findMany({
      where: whereCoaches,
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    })

    if (staffList.length === 0) {
      await sendWhatsAppMessage(
        phone,
        `❌ No hay personal registrado en la *Sede ${branchName}* en este momento. Consulta en recepción.`,
        evoInstance
      )
      return NextResponse.json({ status: 'no_coaches_in_branch' })
    }

    const roleLabels: Record<string, string> = {
      RECEPCION: 'Recepción',
      ENTRENADOR: 'Entrenador',
      TRAINER: 'Entrenador',
      LIMPIEZA: 'Limpieza',
      GERENCIA: 'Gerencia',
      MANAGER: 'Gerencia',
    }

    let msg = `👋 *CALIFICA NUESTRO SERVICIO - SEDE ${branchName.toUpperCase()}*\n\n`
    msg += `¿A qué colaborador o área deseas calificar hoy? Responde con su *número*:\n\n`
    staffList.forEach((c, idx) => {
      const puesto = roleLabels[c.role] || c.role || 'Personal'
      msg += `*${idx + 1}.* ${c.name} _(${puesto})_\n`
    })
    msg += `\n_Ejemplo: Responde *1* para el primer colaborador._`

    await sendWhatsAppMessage(phone, msg, evoInstance)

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

    return NextResponse.json({ status: 'coaches_listed', branch: branchName })
  }

  // FLUJO 2: PAGO DE MENSUALIDAD (MEM)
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
      await sendWhatsAppMessage(
        phone,
        `❌ No hay planes de membresía disponibles para la *Sede ${branchName}* en este momento. Consulta en recepción.`,
        evoInstance
      )
      return NextResponse.json({ status: 'no_plans_in_branch' })
    }

    let msg = `📋 *PLANES DE MENSUALIDAD - SEDE ${branchName.toUpperCase()}*\n\n`
    msg += `Hola *${customer.name}*! Responde con el *número* del plan que deseas abonar en caja:\n\n`

    plans.forEach((p, idx) => {
      const cashbackEst = p.cashbackAmount !== undefined && p.cashbackAmount !== null
        ? Number(p.cashbackAmount).toFixed(2)
        : ((Number(p.price) * Number(tenant.referralCommPct || 0)) / 100).toFixed(2)
      msg += `*${idx + 1}.* ${p.name} — *$${Number(p.price).toFixed(2)} USD*\n   └ 🎁 Ganas *$${cashbackEst} USD* de Cashback\n\n`
    })
    msg += `_Responde con el número de tu plan (ej: *1* o *2*)._`

    await sendWhatsAppMessage(phone, msg, evoInstance)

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

    return NextResponse.json({ status: 'plans_listed', branch: branchName })
  }

  // FLUJO 3: TIENDA RETAIL / BARRA (RET)
  if (actionType === 'RET') {
    const cashbackPct = Number(tenant.storeReferralCommPct)

    // Registra pago en estado PENDING con el branchId de la sede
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

    await sendWhatsAppMessage(
      phone,
      `🥤 *COMPRA EN BARRA - SEDE ${branchName.toUpperCase()}*\n\nHola *${customer.name}*!\n\nTu consumo fue enviado al monitor de recepción de la *Sede ${branchName}*. El staff confirmará los productos y el cashback que recibirás en tu Billetera Digital.\n\n💰 Saldo actual: *$${currentBalance.toFixed(2)} USD*`,
      evoInstance
    )

    return NextResponse.json({ status: 'retail_queued', branch: branchName })
  }

  return NextResponse.json({ status: 'ok' })
}
