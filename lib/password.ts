import crypto from 'node:crypto'

/**
 * Hash de contraseña compatible con el esquema existente del propietario.
 * Solo para código de servidor (Node runtime); no importar desde middleware/Edge.
 */
export function hashPasswordSha256(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex')
}
