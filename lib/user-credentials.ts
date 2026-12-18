export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,29}$/

export function normalizeUsernameInput(value: string): string {
  return value.trim().toLowerCase()
}

export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(normalizeUsernameInput(value))
}

function randomInt(max: number): number {
  const buf = new Uint32Array(1)
  globalThis.crypto.getRandomValues(buf)
  return buf[0] % max
}

function slugifyName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 20)
}

export function generateUsername(name: string): string {
  const base = slugifyName(name) || 'usuario'
  const suffix = String(100 + randomInt(900))
  const username = `${base}${suffix}`.slice(0, 30)
  return isValidUsername(username) ? username : `usuario${suffix}`
}

const PASSWORD_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const PASSWORD_LOWER = 'abcdefghijkmnopqrstuvwxyz'
const PASSWORD_DIGITS = '23456789'
const PASSWORD_ALL = `${PASSWORD_UPPER}${PASSWORD_LOWER}${PASSWORD_DIGITS}`

export function generatePassword(length: number = 12): string {
  const size = Math.max(8, Math.min(32, Math.trunc(length)))
  const chars: string[] = [
    PASSWORD_UPPER[randomInt(PASSWORD_UPPER.length)],
    PASSWORD_LOWER[randomInt(PASSWORD_LOWER.length)],
    PASSWORD_DIGITS[randomInt(PASSWORD_DIGITS.length)],
  ]
  while (chars.length < size) {
    chars.push(PASSWORD_ALL[randomInt(PASSWORD_ALL.length)])
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    const temp = chars[i]
    chars[i] = chars[j]
    chars[j] = temp
  }
  return chars.join('')
}
