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

type ClassScheduleSeed = {
  name: string
  days: number[]
  hours: string
  note: string
}

// Horarios oficiales de disciplinas de Titanus (0=Lunes ... 6=Domingo).
const TITANUS_CLASS_SCHEDULES: Record<string, ClassScheduleSeed[]> = {
  centro: [
    { name: 'Bailoterapia', days: [0, 2, 4], hours: '07:00-08:00', note: '' },
    { name: 'Bailoterapia', days: [0, 1, 2, 3, 4], hours: '19:00-20:00', note: '' },
    { name: 'Funcional', days: [0, 1, 2, 3, 4], hours: '06:00-07:00', note: '' },
    { name: 'Funcional', days: [1, 3], hours: '18:00-19:00', note: '' },
    { name: 'Calistenia', days: [0, 1, 2, 3, 4], hours: '07:00-08:00, 20:00-21:00', note: '' },
    { name: 'Spa', days: [0, 1, 2, 3, 4], hours: '09:00-12:00, 16:00-20:00', note: '' },
    { name: 'MMA', days: [0, 1, 2, 3, 4], hours: '16:00-17:00, 17:00-18:00', note: '' },
  ],
  sur: [
    { name: 'Bailoterapia', days: [0, 1, 2, 3, 4], hours: '20:30-21:30', note: '' },
    { name: 'Calistenia', days: [0, 1, 2, 3, 4], hours: '17:30-18:30', note: '' },
    { name: 'Bodypump', days: [0, 1, 2, 3, 4], hours: '19:00-20:00', note: '' },
    { name: 'MMA', days: [0, 1, 2, 3, 4], hours: '19:30-20:30', note: '' },
  ],
}

async function seedTitanusClassSchedules(mainUrl: string, chatbotUrl: string) {
  if (!mainUrl || !chatbotUrl) return
  const main = await mysql.createConnection(mainUrl)
  const chatbot = await mysql.createConnection(chatbotUrl)
  try {
    const [tenantRows] = await main.query(
      "SELECT id FROM Tenant WHERE slug IN ('fitzone-demo','titanus-gym') OR LOWER(name) LIKE '%titanus%'"
    )
    const tenantIds = (tenantRows as Array<{ id: string }>).map((row) => row.id)
    if (tenantIds.length === 0) return

    for (const tenantId of tenantIds) {
      const [branchRows] = await main.query('SELECT id, name FROM Branch WHERE tenantId = ?', [tenantId])
      const branchNames = new Map<string, string>()
      for (const row of branchRows as Array<{ id: string; name: string }>) {
        branchNames.set(row.id, String(row.name || '').trim().toLowerCase())
      }
      const [settingsRows] = await chatbot.query(
        'SELECT id, branches FROM ChatbotSettings WHERE tenantId = ? LIMIT 1',
        [tenantId]
      )
      const settings = (settingsRows as Array<{ id: string; branches: unknown }>)[0]
      if (!settings) continue
      const branches =
        typeof settings.branches === 'string'
          ? JSON.parse(settings.branches)
          : Array.isArray(settings.branches)
            ? settings.branches
            : []
      let changed = false
      const nextBranches = (Array.isArray(branches) ? branches : []).map((branch: Record<string, unknown>) => {
        const branchId = typeof branch?.branchId === 'string' ? branch.branchId : ''
        const branchName = branchNames.get(branchId) || ''
        const existingClasses = Array.isArray(branch?.classes) ? branch.classes : []
        if (existingClasses.length > 0) return branch
        const desired = TITANUS_CLASS_SCHEDULES[branchName]
        if (!desired || desired.length === 0) return branch
        changed = true
        return { ...branch, classes: desired }
      })
      if (changed) {
        await chatbot.query(
          'UPDATE ChatbotSettings SET branches = ?, version = version + 1, updatedAt = NOW() WHERE id = ?',
          [JSON.stringify(nextBranches), settings.id]
        )
        console.log(`[chatbot:migrate] horarios de disciplinas de Titanus aplicados al tenant ${tenantId}`)
      }
    }
  } finally {
    await main.end()
    await chatbot.end()
  }
}

async function main() {
  await applyFiles(process.env.DATABASE_URL || '', 'DATABASE_URL', [
    'prisma/sql/20261216_chatbot_integration.sql',
    'prisma/sql/20261218_roles_audit.sql',
    'prisma/sql/20261224_branch_coordinates.sql',
  ])
  await verifyTables(process.env.DATABASE_URL || '', 'DATABASE_URL', {
    Branch: ['latitude', 'longitude'],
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
    'prisma/chatbot/migrations/0008_promotion_offer_state/migration.sql',
    'prisma/chatbot/migrations/0009_incident_log/migration.sql',
    'prisma/chatbot/migrations/0010_admin_corrections/migration.sql',
  ])
  await verifyTables(process.env.CHATBOT_DATABASE_URL || '', 'CHATBOT_DATABASE_URL', {
    ChatbotSettings: ['branches', 'humanNotifyPhones'],
    ChatbotPrivacyNotice: ['status', 'pendingMessage'],
    ChatbotConversation: ['summary', 'summaryUpdatedAt', 'promotionOfferSentAt', 'promotionsShownAt'],
    ChatbotIncidentLog: ['kind', 'reason', 'summary', 'userMessage', 'aiRawReply', 'details'],
    ChatbotAdminPhone: ['phone'],
    ChatbotCorrection: ['text'],
  })
  console.log('[chatbot:migrate] tablas del chatbot verificadas')
  await seedTitanusClassSchedules(
    process.env.DATABASE_URL || '',
    process.env.CHATBOT_DATABASE_URL || ''
  )
}

main().catch((error) => {
  console.error('[chatbot:migrate] error:', (error as Error).message)
  process.exit(1)
})
