import fs from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'
import mysql from 'mysql2/promise'

dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true })
dotenv.config({ quiet: true })

function statements(sql: string): string[] {
  return sql
    .split('\n')
    .map((line) => line.replace(/^\s*--.*$/, ''))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean)
}

async function main() {
  const url = process.env.DATABASE_URL || ''
  if (!url) throw new Error('Falta configurar DATABASE_URL')

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('DATABASE_URL no es una URL válida')
  }
  const host = parsed.hostname.toLowerCase()
  const dbName = parsed.pathname.replace(/^\//, '')
  if (host.includes('178.238.238.158') || dbName === 'titanus_gym') {
    throw new Error('Bloqueado: esta migracion es solo para la base local, no produccion/VPS')
  }

  const file = 'prisma/sql/20261218_roles_audit.sql'
  const sql = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8')
  const connection = await mysql.createConnection(url)
  try {
    for (const statement of statements(sql)) {
      await connection.query(statement)
    }
    console.log(`[roles:migrate] aplicado ${file} en host=${parsed.hostname} db=${dbName}`)
  } finally {
    await connection.end()
  }
}

main().catch((error) => {
  console.error('[roles:migrate] error:', (error as Error).message)
  process.exit(1)
})
