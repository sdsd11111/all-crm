import path from 'node:path'
import { randomUUID } from 'node:crypto'
import dotenv from 'dotenv'
import { prisma } from '../lib/prisma'
import { buildOfficialCatalog } from '../lib/chatbot/catalog'
import {
  buildEnrollmentFlowJson,
  ENROLLMENT_FLOW_SCREEN,
} from '../lib/chatbot/enrollment-flow'

dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true })
dotenv.config({ quiet: true })

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(name)
const value = (name: string, fallback = '') => {
  const prefix = `${name}=`
  const found = args.find((arg) => arg.startsWith(prefix))
  return found ? found.slice(prefix.length) : fallback
}

const publish = flag('--publish')
const updateFlowId = value('--flow-id')
const cloneFlowId = value('--clone-flow-id')
const tenantSlug = value('--tenant', process.env.ENROLLMENT_FLOW_TENANT_SLUG || 'titanus-gym')
const flowName = value('--name', `titanus_preinscripcion_${Date.now()}`)
const v2Base = (process.env.ZERNIO_API_V2_URL || 'https://api.zernio.com/v2').trim().replace(/\/$/, '')
const apiKey = (process.env.ZERNIO_API_KEY || '').trim()
const accountId = (process.env.ZERNIO_ACCOUNT_ID || '').trim()

async function zernioFetch(method: string, url: string, body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(method === 'POST' ? { 'Idempotency-Key': randomUUID() } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
  return { ok: response.ok, status: response.status, data }
}

async function main() {
  if (!apiKey || !accountId) throw new Error('Falta ZERNIO_API_KEY o ZERNIO_ACCOUNT_ID en el entorno')
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug }, select: { id: true, name: true } })
  if (!tenant) throw new Error(`No existe el tenant ${tenantSlug}`)
  const [branches, plans] = await Promise.all([
    prisma.branch.findMany({
      where: { tenantId: tenant.id, isActive: true },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, code: true, isMain: true, isActive: true, address: true, phone: true, latitude: true, longitude: true, mapUrl: true },
    }),
    prisma.membershipPlan.findMany({
      where: { tenantId: tenant.id, isActive: true },
      orderBy: { price: 'asc' },
      select: { id: true, name: true, price: true, durationDays: true, isActive: true, branchId: true },
    }),
  ])
  const catalog = buildOfficialCatalog(plans, branches, 'USD')
  const flowJson = buildEnrollmentFlowJson(catalog)
  console.log(`Tenant: ${tenant.name} (${tenantSlug}) · sedes=${catalog.branches.length} · planes=${plans.length}`)

  let flowId = updateFlowId
  if (!flowId) {
    const created = await zernioFetch('POST', `${v2Base}/channels/whatsapp/${accountId}/flows`, {
      name: flowName,
      categories: ['SIGN_UP'],
      ...(cloneFlowId ? { cloneFlowId, asVersion: true } : {}),
    })
    if (!created.ok) {
      console.error('No se pudo crear el Flow:', created.status, JSON.stringify(created.data))
      process.exit(1)
    }
    flowId = String(created.data?.id || '')
    console.log('Flow creado (DRAFT):', flowId, 'versión', created.data?.version)
  }

  const uploaded = await zernioFetch(
    'PATCH',
    `${v2Base}/channels/whatsapp/${accountId}/flows/${flowId}`,
    { flowJson }
  )
  if (!uploaded.ok) {
    console.error('No se pudo subir el Flow JSON:', uploaded.status, JSON.stringify(uploaded.data))
    process.exit(1)
  }
  const validationErrors = Array.isArray(uploaded.data?.validationErrors) ? uploaded.data.validationErrors : []
  if (validationErrors.length > 0) {
    console.error('Errores de validación del Flow JSON:')
    console.error(JSON.stringify(validationErrors, null, 2))
    process.exit(1)
  }
  console.log('Flow JSON subido sin errores de validación.')

  const preview = await zernioFetch(
    'GET',
    `${v2Base}/channels/whatsapp/${accountId}/flows/${flowId}/preview`
  )
  if (preview.ok && typeof preview.data?.previewUrl === 'string') {
    console.log('Vista previa:', preview.data.previewUrl)
  }

  if (publish) {
    const published = await zernioFetch(
      'PATCH',
      `${v2Base}/channels/whatsapp/${accountId}/flows/${flowId}`,
      { status: 'published' }
    )
    if (!published.ok) {
      console.error('No se pudo publicar el Flow:', published.status, JSON.stringify(published.data))
      process.exit(1)
    }
    console.log('Flow publicado:', published.data?.status)
  } else {
    console.log('Flow queda en DRAFT (usa --publish para publicarlo).')
  }

  console.log('')
  console.log('Agrega/actualiza en .env.local:')
  console.log(`ZERNIO_ENROLLMENT_FLOW_ID=${flowId}`)
  console.log(`ZERNIO_ENROLLMENT_FLOW_SCREEN=${ENROLLMENT_FLOW_SCREEN}`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
