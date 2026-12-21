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

async function verifyTables(url: string, label: string, tableColumns: Record<string, string[]>) {
  if (!url) throw new Error(`Falta configurar ${label}`)
  const connection = await mysql.createConnection(url)
  try {
    for (const [table, requiredColumns] of Object.entries(tableColumns)) {
      const [rows] = await connection.query(`SHOW COLUMNS FROM \`${table}\``)
      const existing = new Set((rows as Array<{ Field: string }>).map((row) => row.Field))
      const missing = requiredColumns.filter((column) => !existing.has(column))
      if (missing.length > 0) {
        throw new Error(`${label}: la tabla ${table} no tiene las columnas requeridas: ${missing.join(', ')}`)
      }
    }
    console.log(`[chatbot:migrate] esquema verificado en ${label}`)
  } finally {
    await connection.end()
  }
}

async function main() {
  await applyFiles(process.env.DATABASE_URL || '', 'DATABASE_URL', [
    'prisma/sql/20261216_chatbot_integration.sql',
    'prisma/sql/20261218_roles_audit.sql',
  ])
  await verifyTables(process.env.DATABASE_URL || '', 'DATABASE_URL', {
    Customer: ['cedula', 'isLead', 'leadSource'],
    Payment: ['partnerCustomerId'],
    Staff: ['username', 'loginEnabled'],
    AuditLog: ['id'],
    StaffBranch: ['id'],
  })
  await applyFiles(process.env.CHATBOT_DATABASE_URL || '', 'CHATBOT_DATABASE_URL', [
    'prisma/chatbot/migrations/0001_init/migration.sql',
    'prisma/chatbot/migrations/0002_queue_memory/migration.sql',
    'prisma/chatbot/migrations/0003_general_info/migration.sql',
    'prisma/chatbot/migrations/0004_privacy_notice/migration.sql',
    'prisma/chatbot/migrations/0005_privacy_consent/migration.sql',
    'prisma/chatbot/migrations/0006_conversation_summary/migration.sql',
    'prisma/chatbot/migrations/0007_human_notify_phones/migration.sql',
  ])
  await verifyTables(process.env.CHATBOT_DATABASE_URL || '', 'CHATBOT_DATABASE_URL', {
    ChatbotSettings: ['branches', 'humanNotifyPhones'],
    ChatbotPrivacyNotice: ['status', 'pendingMessage'],
    ChatbotConversation: ['summary', 'summaryUpdatedAt'],
  })
  console.log('[chatbot:migrate] tablas del chatbot verificadas')
}

main().catch((error) => {
  console.error('[chatbot:migrate] error:', (error as Error).message)
  process.exit(1)
})
