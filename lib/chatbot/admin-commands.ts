import { randomUUID } from 'node:crypto'
import { isValidCedula } from '@/lib/cedula'
import type { getChatbotDb } from './db'

type ChatbotDb = ReturnType<typeof getChatbotDb>

export const MAX_CORRECTIONS_PER_TENANT = 30
export const MAX_CORRECTION_LENGTH = 500
export const MAX_ADMIN_PHONES = 20

export type AdminCommand =
  | { kind: 'help' }
  | { kind: 'add_correction'; text: string }
  | { kind: 'list_corrections' }
  | { kind: 'delete_correction'; id: string }

export type AdminCommandResult = {
  status: string
  reply: string
  audit?: {
    action: 'CHATBOT_CORRECTION_SAVE' | 'CHATBOT_CORRECTION_DELETE'
    metadata: Record<string, unknown>
  }
}

export const ADMIN_HELP_TEXT = [
  'Comandos del número autorizado:',
  '• /corregir <instrucción>: guarda una corrección para que el bot la aplique.',
  '• /correcciones: lista las correcciones guardadas.',
  '• /borrar <id>: elimina una corrección por su id.',
  '• /reset: reinicia la conversación.',
  '',
  'También puedes escribir o mandar audio en lenguaje natural para cambiar horarios, cierres y promociones:',
  '• "El lunes cerramos en Centro"',
  '• "Los viernes en Sur abrimos de 08:00 a 13:00"',
  '• "El 25 de diciembre cerrado en todas las sedes"',
  '• "Crea una promoción del 1 al 15 de enero: descripción"',
  '• "Desactiva la promoción [título]"',
  'Ejemplo de corrección: /corregir Si preguntan por sauna, responde que no contamos con sauna.',
  'Las correcciones no cambian precios oficiales ni horarios oficiales; para horarios usa los ejemplos en lenguaje natural o el panel.',
].join('\n')

function normalizeWord(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

export function shortCorrectionId(id: string): string {
  return id.slice(0, 8)
}

export function parseAdminCommand(rawText: string): AdminCommand | null {
  const trimmed = rawText.trim()
  if (!trimmed.startsWith('/')) return null
  const match = trimmed.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/)
  if (!match) return null
  const word = normalizeWord(match[1])
  const rest = (match[2] ?? '').trim()
  if (word === 'ayuda' || word === 'help') return { kind: 'help' }
  if (word === 'corregir' || word === 'correccion') return { kind: 'add_correction', text: rest }
  if (word === 'correcciones' || word === 'lista') return { kind: 'list_corrections' }
  if (word === 'borrar' || word === 'eliminar') {
    return { kind: 'delete_correction', id: rest.replace(/^#/, '').trim() }
  }
  return null
}

export function validateAdminPhones(
  value: unknown
): { ok: true; value: string[] } | { ok: false; errors: string[] } {
  if (value === undefined || value === null) return { ok: true, value: [] }
  if (!Array.isArray(value)) {
    return { ok: false, errors: ['Números autorizados: se requiere una lista de números'] }
  }
  if (value.length > MAX_ADMIN_PHONES) {
    return { ok: false, errors: [`Números autorizados: máximo ${MAX_ADMIN_PHONES} números por empresa`] }
  }
  const errors: string[] = []
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string' && typeof item !== 'number') {
      errors.push('Números autorizados: cada número debe ser texto')
      continue
    }
    const digits = String(item).replace(/\D/g, '')
    if (!/^\d{7,15}$/.test(digits)) {
      errors.push(`Números autorizados: "${String(item).slice(0, 30)}" no es un número válido (7 a 15 dígitos)`)
      continue
    }
    if (seen.has(digits)) continue
    seen.add(digits)
    result.push(digits)
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: result }
}

export function formatCorrectionsList(corrections: Array<{ id: string; text: string }>): string {
  if (corrections.length === 0) return 'No hay correcciones guardadas para este gimnasio.'
  return [
    `Correcciones guardadas (${corrections.length}):`,
    ...corrections.map((item, index) => `${index + 1}. [#${shortCorrectionId(item.id)}] ${item.text}`),
  ].join('\n')
}

/**
 * El número autorizado es un número de pruebas que omite derivaciones y alta de leads,
 * pero si pertenece a un cliente ya registrado con cédula debe pasar por el aviso de
 * privacidad como cualquier cliente.
 */
export function adminPhoneSkipsPrivacyGate(
  isAdminPhone: boolean,
  customer: { cedula?: string | null } | null | undefined
): boolean {
  return isAdminPhone && !(customer && isValidCedula(customer.cedula))
}

export async function isAuthorizedAdminPhone(
  db: ChatbotDb,
  tenantId: string,
  phone: string
): Promise<boolean> {
  try {
    const row = await db.chatbotAdminPhone.findUnique({
      where: { tenantId_phone: { tenantId, phone } },
      select: { id: true },
    })
    return Boolean(row)
  } catch {
    // Si la migración aún no está aplicada, el bot sigue funcionando normal.
    return false
  }
}

export async function executeAdminCommand(input: {
  db: ChatbotDb
  tenantId: string
  command: AdminCommand
  now: Date
}): Promise<AdminCommandResult> {
  const { db, tenantId, command } = input

  if (command.kind === 'help') {
    return { status: 'admin_help', reply: ADMIN_HELP_TEXT }
  }

  if (command.kind === 'list_corrections') {
    const rows = await db.chatbotCorrection.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, text: true },
      take: MAX_CORRECTIONS_PER_TENANT,
    })
    return { status: 'admin_list', reply: formatCorrectionsList(rows) }
  }

  if (command.kind === 'add_correction') {
    const text = command.text.replace(/\s+/g, ' ').trim()
    if (!text) {
      return {
        status: 'admin_usage',
        reply:
          'Uso: /corregir <instrucción>. Ejemplo: /corregir Si preguntan por sauna, responde que no contamos con sauna.',
      }
    }
    if (text.length > MAX_CORRECTION_LENGTH) {
      return {
        status: 'admin_rejected',
        reply: `La corrección es demasiado larga (máximo ${MAX_CORRECTION_LENGTH} caracteres).`,
      }
    }
    const count = await db.chatbotCorrection.count({ where: { tenantId } })
    if (count >= MAX_CORRECTIONS_PER_TENANT) {
      return {
        status: 'admin_rejected',
        reply: `Ya hay ${MAX_CORRECTIONS_PER_TENANT} correcciones guardadas. Borra una con /borrar <id> antes de guardar otra.`,
      }
    }
    const created = await db.chatbotCorrection.create({
      data: { id: randomUUID(), tenantId, text },
      select: { id: true },
    })
    return {
      status: 'admin_correction_saved',
      reply: `Corrección guardada (#${shortCorrectionId(created.id)}). El bot la aplicará en las próximas respuestas.\n\nTexto: ${text}`,
      audit: {
        action: 'CHATBOT_CORRECTION_SAVE',
        metadata: { source: 'WHATSAPP_ADMIN', correctionId: created.id, textLength: text.length },
      },
    }
  }

  const id = command.id.replace(/^#/, '').trim().toLowerCase()
  if (!/^[a-f0-9-]{4,36}$/.test(id)) {
    return { status: 'admin_usage', reply: 'Uso: /borrar <id>. Usa /correcciones para ver los ids.' }
  }
  const matches = await db.chatbotCorrection.findMany({
    where: { tenantId, id: { startsWith: id } },
    select: { id: true },
    take: 2,
  })
  if (matches.length === 0) {
    return { status: 'admin_not_found', reply: `No encontré una corrección con id #${id}.` }
  }
  if (matches.length > 1) {
    return {
      status: 'admin_ambiguous',
      reply: 'Hay más de una corrección con ese id. Escribe más caracteres del id.',
    }
  }
  await db.chatbotCorrection.deleteMany({ where: { tenantId, id: matches[0].id } })
  return {
    status: 'admin_correction_deleted',
    reply: `Corrección #${shortCorrectionId(matches[0].id)} eliminada.`,
    audit: {
      action: 'CHATBOT_CORRECTION_DELETE',
      metadata: { source: 'WHATSAPP_ADMIN', correctionId: matches[0].id },
    },
  }
}
