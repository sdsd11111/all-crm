import type { BotAiContext, BotAiResult } from './ai'

const FALLBACK_REPLY =
  'Para no darte un dato equivocado, te paso con una persona de recepción que te confirma esa información.'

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

const MAX_MESSAGE_PART_CHARS = 380
const MAX_MESSAGE_PARTS = 6
const BULLET_LINE_PATTERN = /^\s*(?:[•\-]|\d+[.)])\s+/

function isHeadingLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed || BULLET_LINE_PATTERN.test(trimmed)) return false
  return trimmed.length <= 80 && !/[.!?]$/.test(trimmed)
}

function splitLongChunkByWords(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const chunks: string[] = []
  let current = ''
  for (const word of words) {
    if (!current) {
      current = word
    } else if (current.length + 1 + word.length > maxChars) {
      chunks.push(current)
      current = word
    } else {
      current += ` ${word}`
    }
  }
  if (current) chunks.push(current)
  return chunks
}

function splitLongBlock(block: string, maxChars: number): string[] {
  const trimmed = block.trim()
  if (!trimmed) return []
  if (trimmed.length <= maxChars) return [trimmed]
  const lines = trimmed
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
  if (lines.length <= 1) return splitLongChunkByWords(trimmed, maxChars)

  const chunks: string[] = []
  let current: string[] = []
  let currentLength = 0
  const flush = () => {
    if (current.length === 0) return
    chunks.push(current.join('\n'))
    current = []
    currentLength = 0
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    const currentHasBullets = current.some((item) => BULLET_LINE_PATTERN.test(item))
    const startsNewSection = currentHasBullets && isHeadingLine(line)
    const wouldOverflow = current.length > 0 && currentLength + 1 + line.length > maxChars
    if (startsNewSection || wouldOverflow) flush()
    current.push(line)
    currentLength += line.length + (current.length > 1 ? 1 : 0)
  }
  flush()

  return chunks.flatMap((chunk) =>
    chunk.length > maxChars * 1.8 ? splitLongChunkByWords(chunk, maxChars) : [chunk]
  )
}

/**
 * Divide una respuesta larga en varios mensajes cortos y naturales para WhatsApp:
 * - separa por párrafos (líneas en blanco);
 * - si un bloque es muy largo o mezcla secciones con listas, lo corta por secciones/líneas;
 * - limita a un máximo de mensajes para no saturar al cliente.
 */
export function splitBotReplyIntoMessages(reply: string): string[] {
  const text = reply.replace(/\r\n/g, '\n').trim()
  if (!text) return []
  const paragraphs = text
    .split(/\n\s*\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
  const parts = paragraphs
    .flatMap((paragraph) => splitLongBlock(paragraph, MAX_MESSAGE_PART_CHARS))
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) return [text]
  if (parts.length > MAX_MESSAGE_PARTS) {
    const head = parts.slice(0, MAX_MESSAGE_PARTS - 1)
    const tail = parts.slice(MAX_MESSAGE_PARTS - 1).join('\n\n')
    return [...head, tail]
  }
  return parts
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

export type GuardrailIssue = {
  code: 'empty_reply' | 'too_long' | 'invented_price' | 'disallowed_url'
  summary: string
  details?: Record<string, unknown>
}

export type GuardrailValidation = {
  result: BotAiResult
  issue?: GuardrailIssue
}

const FALLBACK_RESULT: BotAiResult = {
  reply: FALLBACK_REPLY,
  handoff: true,
  controlMode: 'HUMAN',
  serverAuthored: true,
}

/**
 * Validación del servidor sobre la respuesta de la IA:
 * - No permite importes que no existan en los planes oficiales.
 * - No permite URLs que no estén en los datos oficiales autorizados.
 * Si algo falla, no se envía la respuesta inventada: se deriva a recepción.
 * Devuelve además el detalle del bloqueo para registrarlo en los logs del bot.
 */
export function validateBotReplyDetailed(result: BotAiResult, context: BotAiContext): GuardrailValidation {
  const reply = normalizeWhatsAppFormatting(result.reply)
  if (!reply) {
    return {
      result: FALLBACK_RESULT,
      issue: { code: 'empty_reply', summary: 'La IA devolvió una respuesta vacía.' },
    }
  }
  if (reply.length > 4000) {
    return {
      result: FALLBACK_RESULT,
      issue: {
        code: 'too_long',
        summary: `La IA devolvió una respuesta demasiado larga (${reply.length} caracteres).`,
        details: { length: reply.length },
      },
    }
  }

  const passThrough = {
    reply,
    handoff: result.handoff === true,
    ...(result.controlMode ? { controlMode: result.controlMode } : {}),
    ...(result.reset ? { reset: true } : {}),
    ...(result.promotionsShown ? { promotionsShown: true } : {}),
    ...(result.serverAuthored ? { serverAuthored: true } : {}),
    ...(result.handoffReason ? { handoffReason: result.handoffReason } : {}),
    ...(result.handoffSummary ? { handoffSummary: result.handoffSummary } : {}),
    ...(result.handoffSource ? { handoffSource: result.handoffSource } : {}),
    ...(result.enrollmentStart ? { enrollmentStart: result.enrollmentStart } : {}),
    ...(result.diagnostic ? { diagnostic: result.diagnostic } : {}),
  }

  // Las respuestas factuales generadas por herramientas del servidor no pasan
  // por validación de precios de planes (p. ej. saldo de billetera).
  if (result.serverAuthored) return { result: passThrough }

  const allowedPrices = new Set<number>()
  for (const branch of context.catalog.branches) {
    for (const plan of branch.plans) {
      const numeric = Number(plan.price)
      if (Number.isFinite(numeric)) allowedPrices.add(Number(numeric.toFixed(2)))
    }
  }
  const unknownAmounts = Array.from(
    new Set(
      moneyAmounts(reply)
        .map((amount) => Number(amount.toFixed(2)))
        .filter((amount) => !allowedPrices.has(amount))
    )
  )
  if (unknownAmounts.length > 0) {
    return {
      result: FALLBACK_RESULT,
      issue: {
        code: 'invented_price',
        summary: `La IA respondió con un monto que no está en los planes oficiales: ${unknownAmounts.join(', ')}.`,
        details: { unknownAmounts },
      },
    }
  }

  const officialText = JSON.stringify({
    catalog: context.catalog,
    settings: context.settings,
    corrections: context.corrections ?? [],
  })
  const disallowedUrls = urlsIn(reply).filter((url) => !officialText.includes(url))
  if (disallowedUrls.length > 0) {
    return {
      result: FALLBACK_RESULT,
      issue: {
        code: 'disallowed_url',
        summary: `La IA incluyó un enlace no autorizado: ${disallowedUrls.join(', ')}.`,
        details: { disallowedUrls },
      },
    }
  }

  return { result: passThrough }
}

export function validateBotReply(result: BotAiResult, context: BotAiContext): BotAiResult {
  return validateBotReplyDetailed(result, context).result
}

/** Instrucción para que la IA corrija una respuesta bloqueada por guardrail antes de derivar. */
export function buildGuardrailCorrection(issue: GuardrailIssue): string {
  if (issue.code === 'invented_price') {
    const amounts = Array.isArray(issue.details?.unknownAmounts)
      ? issue.details?.unknownAmounts
      : []
    return `Tu respuesta anterior fue bloqueada porque incluía un monto que no es un precio oficial de plan${
      amounts.length ? ` (${amounts.join(', ')})` : ''
    }. Responde de nuevo usando ÚNICAMENTE los precios oficiales exactos que devuelve consultar_planes; no dividas ni calcules precios por persona ni totales de varios meses. Si el plan existe en la sede, responde con su nombre y su precio oficial total; no derives a recepción.`
  }
  if (issue.code === 'disallowed_url') {
    return 'Tu respuesta anterior fue bloqueada porque incluía un enlace no autorizado. Responde de nuevo sin enlaces inventados; usa solo la información oficial de las herramientas.'
  }
  return 'Tu respuesta anterior fue bloqueada por el servidor. Responde de nuevo de forma breve usando solo información oficial de las herramientas.'
}
