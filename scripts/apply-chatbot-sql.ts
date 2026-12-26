import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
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
    {
      name: 'Spa',
      days: [0, 1, 2, 3, 4],
      hours: '09:30-13:00, 15:30-19:00',
      note: 'Tratamiento facial, tratamientos corporales y masajes corporales',
    },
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

const SPA_CENTRO = {
  name: 'Spa',
  days: [0, 1, 2, 3, 4],
  hours: '09:30-13:00, 15:30-19:00',
  note: 'Tratamiento facial, tratamientos corporales y masajes corporales',
}
const SPA_SERVICE = 'Spa (solo sede Centro): tratamiento facial, tratamientos corporales y masajes corporales'
const SPA_NOTE = 'El servicio de Spa solo está disponible en la sede Centro; en Sur y UTPL no se ofrece.'

function asJson(value: unknown, fallback: unknown) {
  if (value === null || value === undefined) return fallback
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

/**
 * Migración idempotente de configuración FitZone Demo -> Titanus real:
 * - asegura el Spa actualizado en la sede Centro de ambos tenants;
 * - copia ChatbotSettings (sedes remapeadas), números autorizados y correcciones
 *   solo si titanus-gym todavía no tiene configuración;
 * - crea la integración gym_bot para titanus-gym solo si no existe.
 * No modifica FitZone Demo salvo el Spa indicado y no borra datos.
 */
async function ensureTitanusMigration(mainUrl: string, chatbotUrl: string) {
  if (!mainUrl || !chatbotUrl) return
  const main = await mysql.createConnection(mainUrl)
  const chatbot = await mysql.createConnection(chatbotUrl)
  const norm = (value: unknown) => String(value || '').trim().toLowerCase()
  try {
    const [tenantRows] = await main.query(
      "SELECT id, slug FROM Tenant WHERE slug IN ('fitzone-demo','titanus-gym')"
    )
    const tenants = tenantRows as Array<{ id: string; slug: string }>
    const demo = tenants.find((tenant) => tenant.slug === 'fitzone-demo')
    const titanus = tenants.find((tenant) => tenant.slug === 'titanus-gym')
    if (!demo || !titanus) return

    const [branchRows] = await main.query(
      'SELECT id, tenantId, name, code FROM Branch WHERE tenantId IN (?, ?)',
      [demo.id, titanus.id]
    )
    const branches = branchRows as Array<{ id: string; tenantId: string; name: string; code: string }>
    const centroDemo = branches.find((b) => b.tenantId === demo.id && norm(b.name) === 'centro')
    const centroTitanus = branches.find((b) => b.tenantId === titanus.id && norm(b.name) === 'centro')
    const targetByName = new Map(branches.filter((b) => b.tenantId === titanus.id).map((b) => [norm(b.name), b.id]))
    const targetByCode = new Map(branches.filter((b) => b.tenantId === titanus.id).map((b) => [norm(b.code), b.id]))
    const branchIdMap = new Map<string, string>()
    for (const b of branches.filter((item) => item.tenantId === demo.id)) {
      const mapped = targetByName.get(norm(b.name)) || targetByCode.get(norm(b.code))
      if (mapped) branchIdMap.set(b.id, mapped)
    }

    const [settingsRows] = await chatbot.query(
      'SELECT * FROM ChatbotSettings WHERE tenantId IN (?, ?)',
      [demo.id, titanus.id]
    )
    const settings = settingsRows as Array<Record<string, any>>
    const demoRow = settings.find((row) => row.tenantId === demo.id)
    const titanusRow = settings.find((row) => row.tenantId === titanus.id)

    const ensureSpa = async (row: Record<string, any> | undefined, centroBranchId: string | undefined) => {
      if (!row || !centroBranchId) return row
      const rowBranches = asJson(row.branches, []) as Array<Record<string, any>>
      const info = (asJson(row.generalInfo, null) as Record<string, any> | null) || {}
      let changed = false
      const centro = Array.isArray(rowBranches)
        ? rowBranches.find((branch) => branch.branchId === centroBranchId)
        : null
      if (centro) {
        const classes = Array.isArray(centro.classes) ? centro.classes : []
        const index = classes.findIndex((item) => /^spa$/i.test(String(item?.name || '').trim()))
        if (index >= 0) {
          const current = classes[index]
          if (
            current.hours !== SPA_CENTRO.hours ||
            current.note !== SPA_CENTRO.note ||
            JSON.stringify(current.days || []) !== JSON.stringify(SPA_CENTRO.days)
          ) {
            classes[index] = { ...current, ...SPA_CENTRO, days: current.days?.length ? current.days : SPA_CENTRO.days }
            centro.classes = classes
            changed = true
          }
        } else {
          classes.push({ ...SPA_CENTRO })
          centro.classes = classes
          changed = true
        }
      }
      const services = Array.isArray(info.servicios) ? info.servicios : []
      const notes = Array.isArray(info.notas) ? info.notas : []
      if (!services.some((item: unknown) => /^spa\b/i.test(String(item).trim()))) {
        services.push(SPA_SERVICE)
        info.servicios = services
        changed = true
      }
      if (!notes.some((item: unknown) => /servicio de spa/i.test(String(item)))) {
        notes.push(SPA_NOTE)
        info.notas = notes
        changed = true
      }
      if (!changed) return row
      const nextVersion = Number(row.version || 0) + 1
      await chatbot.query(
        'UPDATE ChatbotSettings SET branches = ?, generalInfo = ?, version = ?, updatedBy = ?, updatedAt = NOW(3) WHERE id = ? AND version = ?',
        [JSON.stringify(rowBranches), JSON.stringify(info), nextVersion, 'migracion_spa', row.id, row.version]
      )
      console.log(`[chatbot:migrate] Spa actualizado en tenant ${row.tenantId}`)
      return { ...row, branches: JSON.stringify(rowBranches), generalInfo: JSON.stringify(info), version: nextVersion }
    }

    const demoSynced = await ensureSpa(demoRow, centroDemo?.id)
    const titanusSynced = await ensureSpa(titanusRow, centroTitanus?.id)

    if (!titanusSynced && demoSynced) {
      const demoBranches = asJson(demoSynced.branches, []) as Array<Record<string, any>>
      const mappedBranches = demoBranches.map((branch) => {
        const mapped = branchIdMap.get(branch.branchId)
        if (!mapped) throw new Error(`No se encontró sede de titanus-gym para ${branch.branchId}`)
        return { ...branch, branchId: mapped }
      })
      await chatbot.query(
        'INSERT INTO ChatbotSettings (id, tenantId, branches, generalInfo, humanNotifyPhones, version, updatedBy, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, NOW(3), NOW(3))',
        [
          randomUUID(),
          titanus.id,
          JSON.stringify(mappedBranches),
          JSON.stringify(asJson(demoSynced.generalInfo, null) || {}),
          JSON.stringify(asJson(demoSynced.humanNotifyPhones, [])),
          demoSynced.version,
          'MIGRACION_FITZONE_DEMO',
        ]
      )
      console.log(`[chatbot:migrate] ChatbotSettings copiado de fitzone-demo a titanus-gym (versión ${demoSynced.version})`)
    }

    try {
      const [demoPhones] = await chatbot.query(
        'SELECT phone FROM ChatbotAdminPhone WHERE tenantId = ?',
        [demo.id]
      )
      for (const row of demoPhones as Array<{ phone: string }>) {
        const [exists] = await chatbot.query(
          'SELECT id FROM ChatbotAdminPhone WHERE tenantId = ? AND phone = ? LIMIT 1',
          [titanus.id, row.phone]
        )
        if ((exists as unknown[]).length === 0) {
          await chatbot.query(
            'INSERT INTO ChatbotAdminPhone (id, tenantId, phone, createdAt, createdBy) VALUES (?, ?, ?, NOW(3), ?)',
            [randomUUID(), titanus.id, row.phone, 'MIGRACION_FITZONE_DEMO']
          )
        }
      }
      const [demoCorrections] = await chatbot.query(
        'SELECT text FROM ChatbotCorrection WHERE tenantId = ?',
        [demo.id]
      )
      for (const row of demoCorrections as Array<{ text: string }>) {
        const [exists] = await chatbot.query(
          'SELECT id FROM ChatbotCorrection WHERE tenantId = ? AND text = ? LIMIT 1',
          [titanus.id, row.text]
        )
        if ((exists as unknown[]).length === 0) {
          await chatbot.query(
            'INSERT INTO ChatbotCorrection (id, tenantId, text, createdBy, createdAt, updatedAt) VALUES (?, ?, ?, ?, NOW(3), NOW(3))',
            [randomUUID(), titanus.id, row.text, 'MIGRACION_FITZONE_DEMO']
          )
        }
      }
      // Número interno autorizado del propietario (debe existir en ambos tenants para pruebas).
      for (const tenantId of [demo.id, titanus.id]) {
        for (const phone of ['593967491847']) {
          const [exists] = await chatbot.query(
            'SELECT id FROM ChatbotAdminPhone WHERE tenantId = ? AND phone = ? LIMIT 1',
            [tenantId, phone]
          )
          if ((exists as unknown[]).length === 0) {
            await chatbot.query(
              'INSERT INTO ChatbotAdminPhone (id, tenantId, phone, createdAt, createdBy) VALUES (?, ?, ?, NOW(3), ?)',
              [randomUUID(), tenantId, phone, 'MIGRACION_ADMIN']
            )
            console.log(
              `[chatbot:migrate] número autorizado ${phone} agregado a ${tenantId === titanus.id ? 'titanus-gym' : 'fitzone-demo'}`
            )
          }
        }
      }
    } catch (error) {
      console.log('[chatbot:migrate] aviso copiando número autorizado/correcciones:', (error as Error).message)
    }

    try {
      const [existing] = await main.query(
        "SELECT id FROM ChatbotIntegration WHERE evolutionInstanceName = 'gym_bot' LIMIT 1"
      )
      if ((existing as unknown[]).length === 0) {
        await main.query(
          "INSERT INTO ChatbotIntegration (id, tenantId, evolutionInstanceName, enabled, textEnabled, audioEnabled, imageEnabled, activationVersion, activatedAt, activatedBy, createdAt, updatedAt) VALUES (?, ?, 'gym_bot', 1, 1, 1, 0, 2, NOW(3), 'migracion-fitzone-demo', NOW(3), NOW(3))",
          [randomUUID(), titanus.id]
        )
        console.log('[chatbot:migrate] integración gym_bot creada para titanus-gym')
      }
    } catch (error) {
      console.log('[chatbot:migrate] aviso creando integración gym_bot:', (error as Error).message)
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
    'prisma/chatbot/migrations/0011_enrollment/migration.sql',
  ])
  await verifyTables(process.env.CHATBOT_DATABASE_URL || '', 'CHATBOT_DATABASE_URL', {
    ChatbotSettings: ['branches', 'humanNotifyPhones'],
    ChatbotPrivacyNotice: ['status', 'pendingMessage'],
    ChatbotConversation: ['summary', 'summaryUpdatedAt', 'promotionOfferSentAt', 'promotionsShownAt'],
    ChatbotIncidentLog: ['kind', 'reason', 'summary', 'userMessage', 'aiRawReply', 'details'],
    ChatbotAdminPhone: ['phone'],
    ChatbotCorrection: ['text'],
    ChatbotEnrollmentDraft: ['step', 'conversationKey'],
    ChatbotEnrollmentRequest: ['cedula', 'paymentMethod', 'status'],
  })
  console.log('[chatbot:migrate] tablas del chatbot verificadas')
  await ensureTitanusMigration(
    process.env.DATABASE_URL || '',
    process.env.CHATBOT_DATABASE_URL || ''
  )
  await seedTitanusClassSchedules(
    process.env.DATABASE_URL || '',
    process.env.CHATBOT_DATABASE_URL || ''
  )
}

main().catch((error) => {
  console.error('[chatbot:migrate] error:', (error as Error).message)
  process.exit(1)
})
