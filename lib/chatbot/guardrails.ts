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
    ...(result.promotionsShown ? { promotionsShown: true } : {}),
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
