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

async function applyFiles(url: string, label: string, files: string[]) {
  if (!url) throw new Error(`Falta configurar ${label}`)
  const connection = await mysql.createConnection(url)
  try {
    for (const file of files) {
      const sql = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8')
      for (const statement of statements(sql)) {
        await connection.query(statement)
      }
      console.log(`[chatbot:migrate] aplicado ${file}`)
    }
  } finally {
    await connection.end()
  }
}

async function main() {
  await applyFiles(process.env.DATABASE_URL || '', 'DATABASE_URL', [
    'prisma/sql/20261216_chatbot_integration.sql',
    'prisma/sql/20261218_roles_audit.sql',
  ])
  await applyFiles(process.env.CHATBOT_DATABASE_URL || '', 'CHATBOT_DATABASE_URL', [
    'prisma/chatbot/migrations/0001_init/migration.sql',
    'prisma/chatbot/migrations/0002_queue_memory/migration.sql',
    'prisma/chatbot/migrations/0003_general_info/migration.sql',
    'prisma/chatbot/migrations/0004_privacy_notice/migration.sql',
    'prisma/chatbot/migrations/0005_privacy_consent/migration.sql',
    'prisma/chatbot/migrations/0006_conversation_summary/migration.sql',
  ])
  console.log('[chatbot:migrate] tablas del chatbot verificadas')
}

main().catch((error) => {
  console.error('[chatbot:migrate] error:', (error as Error).message)
  process.exit(1)
})
