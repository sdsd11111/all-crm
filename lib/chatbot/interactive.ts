import type { OfficialCatalog } from './catalog'
import { ENROLLMENT_AHORITA_PAYMENT_URL, getEnrollmentBanks } from './enrollment'
import type { ZernioCarouselCard, ZernioInteractivePayload } from './zernio'

/**
 * Mensajes nativos de WhatsApp para el chatbot (botones, listas y CTA URL).
 * Los ids de botones/listas son texto natural (nombre de sede, plan, banco, etc.)
 * para que el mismo flujo funcione igual si la persona escribe en vez de tocar.
 */

export function buildMainMenuInteractive(): ZernioInteractivePayload {
  return {
    type: 'list',
    headerText: '💪 Titanus Gym',
    bodyText: '¿En qué te puedo ayudar? 😊 Elige una opción o escríbeme lo que necesites.',
    buttonLabel: 'Ver opciones 👇',
    sectionTitle: '📋 Opciones',
    rows: [
      {
        id: 'Quiero ver los planes y precios',
        title: '📋 Ver planes',
        description: '💵 Planes y precios oficiales',
      },
      {
        id: 'Quiero ver los horarios',
        title: '🕐 Horarios',
        description: '📅 Horarios de atención',
      },
      {
        id: 'Quiero ver las sedes y ubicación',
        title: '📍 Sedes y ubicación',
        description: '🗺️ Direcciones y sedes',
      },
      {
        id: 'Quiero inscribirme',
        title: '📝 Inscribirme',
        description: '✅ Pre-inscripción',
      },
    ],
  }
}

const BRANCH_BOT_IMAGES: Array<{ match: RegExp; file: string }> = [
  { match: /\b(jaguares|utpl)\b/, file: 'Jaguares bot.webp' },
  { match: /\bsur\b/, file: 'Sur bot.webp' },
  { match: /\bcentro\b/, file: 'Centro bot.webp' },
]

/** URL pública de la foto de la sede para el carrusel del bot (archivos en dashboard/public). */
export function resolveBranchBotImageUrl(branch: { name: string; code?: string | null }): string | null {
  const label = `${branch.name} ${branch.code || ''}`.toLowerCase()
  const found = BRANCH_BOT_IMAGES.find((item) => item.match.test(label))
  if (!found) return null
  const baseAppUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://app.titanusfitness.com').replace(/\/$/, '')
  return `${baseAppUrl}/${encodeURIComponent(found.file)}`
}

/** Carrusel de sedes con foto (2 a 10 sedes y todas con imagen conocida). */
export function buildBranchCarousel(
  branches: Array<{ name: string; code?: string | null; isMain?: boolean }>,
  bodyText: string
): { bodyText: string; cards: ZernioCarouselCard[] } | null {
  const usable = branches.filter((branch) => branch?.name?.trim())
  if (usable.length < 2 || usable.length > 10) return null
  const images = usable.map((branch) => resolveBranchBotImageUrl(branch))
  if (!images.every((url): url is string => Boolean(url))) return null
  return {
    bodyText,
    cards: usable.map((branch, idx) => ({
      imageUrl: images[idx] as string,
      bodyText: `📍 *Sede ${branch.name.trim()}*${branch.isMain ? '\n👑 Sede Matriz' : ''}`,
      buttonId: branch.name.trim(),
      buttonTitle: 'Elegir sede',
    })),
  }
}

/**
 * Botones/listas rápidas para elegir sede cuando el bot pregunta por la sede
 * (consulta de planes, horarios o sedes).
 */
export function buildBranchQuickChoice(
  branches: Array<{ name: string }>
): ZernioInteractivePayload | null {
  const usable = branches.filter((branch) => branch?.name?.trim())
  if (usable.length === 0) return null
  if (usable.length <= 3) {
    return {
      type: 'button',
      headerText: '📍 Elige tu sede',
      bodyText: '¿En qué sede? 🤔',
      buttons: usable.map((branch) => ({
        id: branch.name.trim(),
        title: `📍 Sede ${branch.name.trim()}`,
      })),
    }
  }
  if (usable.length <= 10) {
    return {
      type: 'list',
      headerText: '📍 Elige tu sede',
      bodyText: '¿En qué sede? 🤔',
      buttonLabel: 'Elegir sede 📍',
      sectionTitle: '📍 Sedes disponibles',
      rows: usable.map((branch) => ({
        id: branch.name.trim(),
        title: `📍 Sede ${branch.name.trim()}`,
      })),
    }
  }
  return null
}

/** Botón CTA nativo para abrir el aviso de privacidad. */
export function buildPrivacyNoticeCta(url: string): ZernioInteractivePayload {
  return {
    type: 'cta_url',
    headerText: '🔒 Aviso de privacidad',
    bodyText:
      '🔐 Para continuar chateando necesitamos tu autorización para tratar tus datos personales. Revisa y acepta o rechaza nuestro aviso de privacidad.',
    displayText: '🔐 Revisar aviso',
    url,
  }
}

/** Botón CTA para que un cliente en retención de privacidad vuelva a autorizar y conversar. */
export function buildPrivacyReactivateCta(url: string): ZernioInteractivePayload {
  return {
    type: 'cta_url',
    headerText: '🔒 Aviso de privacidad',
    bodyText: '💬 Para volver a conversar con el asistente, revisa y acepta el aviso de privacidad.',
    displayText: 'Aceptar y conversar',
    url,
  }
}

/** Botón CTA que abre el formulario web de pre-inscripción en el navegador de WhatsApp. */
export function buildEnrollmentFormCta(url: string): ZernioInteractivePayload {
  return {
    type: 'cta_url',
    headerText: '📝 Pre-inscripción',
    bodyText:
      '📝 Completa tu pre-inscripción en este formulario rápido y toca Enviar. Al terminar podrás volver al chat.',
    displayText: '📝 Inscribirme aquí',
    url,
  }
}

/** Botón CTA nativo para pagar la pre-inscripción con el link fijo de Ahorita (Banco de Loja). */
export function buildEnrollmentPaymentCta(bodyText?: string): ZernioInteractivePayload {
  const clean = String(bodyText ?? '').trim()
  return {
    type: 'cta_url',
    headerText: '💳 Pago de pre-inscripción',
    bodyText:
      clean ||
      '💳 Paga tu membresía con Ahorita Banco de Loja y luego envíame la captura o comprobante por aquí.',
    displayText: '💳 Pagar ahora',
    url: ENROLLMENT_AHORITA_PAYMENT_URL,
  }
}

/** Reemplaza el texto visible del mensaje interactivo (conserva botones/listas). */
export function withInteractiveBody(
  payload: ZernioInteractivePayload,
  bodyText: string
): ZernioInteractivePayload {
  const clean = String(bodyText ?? '').trim()
  if (!clean || payload.type === 'cta_url') return payload
  const text = clean.length > 1020 ? `${clean.slice(0, 1019).trimEnd()}…` : clean
  return { ...payload, bodyText: text }
}

/** Detecta si una respuesta del bot está pidiendo al cliente que elija una sede. */
export function replyAsksForBranch(reply: string): boolean {
  const text = String(reply ?? '')
  if (!text.trim()) return false
  return (
    /\b(?:en\s+)?(?:cu[aá]l|qu[eé])\s+(?:(?:de\s+)?(?:las\s+|nuestras\s+)?sedes?\b|te\s+(?:interesa|queda|sirve|conviene)\b|prefieres\b|quieres\b|buscas\b)/i.test(
      text
    ) ||
    /\belige\s+(?:la\s+|una\s+|tu\s+)?sede\b/i.test(text) ||
    /\bselecciona\s+(?:la\s+|una\s+|tu\s+)?sede\b/i.test(text)
  )
}

/**
 * Botones/listas nativos del formulario de pre-inscripción según el paso actual.
 * En pasos de datos libres (nombres, apellidos, cédula, captura) devuelve null.
 */
export function buildEnrollmentStepInteractive(input: {
  step: string | null | undefined
  catalog: OfficialCatalog
  branchId?: string | null
}): ZernioInteractivePayload | null {
  const step = input.step
  if (step === 'SEDE') {
    const branches = input.catalog.branches.filter((branch) => branch?.name?.trim())
    if (branches.length === 0) return null
    if (branches.length <= 3) {
      return {
        type: 'button',
        headerText: '📝 Pre-inscripción',
        bodyText: '¿En qué sede quieres inscribirte? 📍',
        buttons: branches.map((branch) => ({
          id: branch.name.trim(),
          title: `📍 Sede ${branch.name.trim()}`,
        })),
      }
    }
    if (branches.length <= 10) {
      const rows = branches.map((branch) => ({
        id: branch.name.trim(),
        title: `📍 Sede ${branch.name.trim()}`,
      }))
      if (rows.length < 10) {
        rows.push({ id: 'Cancelar', title: '❌ Cancelar' })
      }
      return {
        type: 'list',
        headerText: '📝 Pre-inscripción',
        bodyText: '¿En qué sede quieres inscribirte? 📍',
        buttonLabel: 'Elegir sede 📍',
        sectionTitle: '📍 Sedes disponibles',
        rows,
      }
    }
    return null
  }

  if (step === 'PLAN') {
    const branch = input.catalog.branches.find((item) => item.id === input.branchId)
    if (!branch || branch.plans.length === 0 || branch.plans.length > 10) return null
    const rows = branch.plans.map((plan) => ({
      id: plan.name,
      title: `📋 ${plan.name}`,
      description: `💵 USD ${plan.price} · ${plan.durationDays} días`,
    }))
    if (rows.length < 10) {
      rows.push({ id: 'Cancelar', title: '❌ Cancelar', description: 'Salir de la pre-inscripción' })
    }
    return {
      type: 'list',
      headerText: `📋 Planes · ${branch.name}`,
      bodyText: `Elige el plan que quieres en ${branch.name} 💪`,
      buttonLabel: 'Ver planes 📋',
      sectionTitle: '📋 Planes disponibles',
      rows,
    }
  }

  if (step === 'PAGO') {
    return {
      type: 'button',
      headerText: '💳 Forma de pago',
      bodyText: '¿Cómo prefieres pagar? 💵',
      buttons: [
        { id: 'Efectivo en caja', title: '💵 Efectivo en caja' },
        { id: 'Transferencia', title: '🏦 Transferencia' },
        { id: 'Cancelar', title: '❌ Cancelar' },
      ],
    }
  }

  if (step === 'BANCO') {
    const branch = input.catalog.branches.find((item) => item.id === input.branchId)
    const banks = getEnrollmentBanks(branch ? `${branch.name} ${branch.code}` : null)
    if (banks.length === 0) return null
    return {
      type: 'button',
      headerText: '🏦 Transferencia',
      bodyText: '¿Con qué banco quieres hacer la transferencia? 🏦',
      buttons: [
        ...banks.slice(0, 2).map((bank, index) => ({
          id: bank.name,
          title: index === 0 ? '🏦 Banco de Loja' : '🏦 Pichincha',
        })),
        { id: 'Cancelar', title: '❌ Cancelar' },
      ],
    }
  }

  return null
}
