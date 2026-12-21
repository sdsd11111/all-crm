import type { BotAiContext, BotAiResult } from './ai'

const FALLBACK_REPLY = 'No puedo confirmar esa información. Te derivo con recepción para revisarla.'

/**
 * Deja el texto en formato plano y profesional para WhatsApp:
 * sin asteriscos (* o **), sin encabezados ###, sin backticks y sin
 * marcas Markdown de negrita/subrayado.
 */
export function normalizeWhatsAppFormatting(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/`+/g, '')
    .replace(/\*+/g, '')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|$)/g, '$1$2')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

function moneyAmounts(text: string): number[] {
  const amounts: number[] = []
  const patterns = [
    /(?:\$|USD\s*)\s*(\d{1,5}(?:[.,]\d{1,2})?)/gi,
    /(\d{1,5}(?:[.,]\d{1,2})?)\s*USD/gi,
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const normalized = match[1].replace(',', '.')
      const parsed = Number(normalized)
      if (Number.isFinite(parsed)) amounts.push(parsed)
    }
  }
  return amounts
}

function urlsIn(text: string): string[] {
  return Array.from(text.matchAll(/https?:\/\/[^\s)]+/gi)).map((match) => match[0].replace(/[.,;]+$/, ''))
}

/**
 * Validación del servidor sobre la respuesta de la IA:
 * - No permite importes que no existan en los planes oficiales.
 * - No permite URLs que no estén en los datos oficiales autorizados.
 * Si algo falla, no se envía la respuesta inventada: se deriva a recepción.
 */
export function validateBotReply(result: BotAiResult, context: BotAiContext): BotAiResult {
  const reply = normalizeWhatsAppFormatting(result.reply)
  if (!reply || reply.length > 4000) {
    return { reply: FALLBACK_REPLY, handoff: true, controlMode: 'HUMAN', serverAuthored: true }
  }

  const passThrough = {
    reply,
    handoff: result.handoff === true,
    ...(result.controlMode ? { controlMode: result.controlMode } : {}),
    ...(result.reset ? { reset: true } : {}),
    ...(result.serverAuthored ? { serverAuthored: true } : {}),
  }

  // Las respuestas factuales generadas por herramientas del servidor no pasan
  // por validación de precios de planes (p. ej. saldo de billetera).
  if (result.serverAuthored) return passThrough

  const allowedPrices = new Set<number>()
  for (const branch of context.catalog.branches) {
    for (const plan of branch.plans) {
      const numeric = Number(plan.price)
      if (Number.isFinite(numeric)) allowedPrices.add(Number(numeric.toFixed(2)))
    }
  }
  for (const amount of moneyAmounts(reply)) {
    if (!allowedPrices.has(Number(amount.toFixed(2)))) {
      return { reply: FALLBACK_REPLY, handoff: true, controlMode: 'HUMAN', serverAuthored: true }
    }
  }

  const officialText = JSON.stringify({ catalog: context.catalog, settings: context.settings })
  for (const url of urlsIn(reply)) {
    if (!officialText.includes(url)) {
      return { reply: FALLBACK_REPLY, handoff: true, controlMode: 'HUMAN', serverAuthored: true }
    }
  }

  return passThrough
}
