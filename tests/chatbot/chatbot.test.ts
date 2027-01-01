import test from 'node:test'
import assert from 'node:assert/strict'
import { CHATBOT_POLICY } from '../../lib/chatbot/config'
import {
  buildOfficialCatalog,
  detectBranchInText,
  planAppliesToBranch,
  formatOfficialPrice,
} from '../../lib/chatbot/catalog'
import {
  DEFAULT_CHATBOT_SETTINGS,
  parseChatbotSettingsUpdate,
  resolveNotifyPhonesForBranch,
  resolveNotifyRecipients,
  validateChatbotSettings,
  type ChatbotSettings,
} from '../../lib/chatbot/settings'
import { runDemoSimulator } from '../../lib/chatbot/simulator'
import { generateChatbotApiKey, hashChatbotApiKey, readBearerToken } from '../../lib/chatbot/auth'
import { getChatbotTenantStatus, matchesChatbotFilter, type TenantChatbotSummary } from '../../lib/chatbot/status'
import {
  classifyIncomingMessage,
  isResetCommand,
  isStrictQrCommand,
  looksLikePersonName,
  type ClubStateSnapshot,
} from '../../lib/chatbot/classifier'
import {
  buildGuardrailCorrection,
  normalizeWhatsAppFormatting,
  splitBotReplyIntoMessages,
  validateBotReply,
  validateBotReplyDetailed,
} from '../../lib/chatbot/guardrails'
import { logChatbotIncident } from '../../lib/chatbot/incidents'
import {
  MAX_CORRECTION_LENGTH,
  adminPhoneSkipsPrivacyGate,
  executeAdminCommand,
  parseAdminCommand,
  validateAdminPhones,
} from '../../lib/chatbot/admin-commands'
import {
  ENROLLMENT_AHORITA_PAYMENT_URL,
  ENROLLMENT_CAPTURE_MARKER,
  isAhoritaBankName,
  buildEnrollmentBankDataMessage,
  buildEnrollmentHandoffSummary,
  buildEnrollmentStart,
  describeEnrollmentDraft,
  getEnrollmentBanks,
  isEnrollmentCancel,
  isEnrollmentStartPhrase,
  isInPersonOnlyPlan,
  matchEnrollmentBank,
  matchEnrollmentPlan,
  normalizeEnrollmentPersonName,
  extractEcuadorianCedula,
  parseEnrollmentIdentityFromMessage,
  parseEnrollmentPayment,
  parseFullEnrollmentName,
  processEnrollmentFlowResponse,
  processEnrollmentMessage,
  resolveEnrollmentBranch,
} from '../../lib/chatbot/enrollment'
import {
  ENROLLMENT_FLOW_SCREEN,
  buildEnrollmentFlowJson,
  decodeEnrollmentFlowMarker,
  encodeEnrollmentFlowMarker,
} from '../../lib/chatbot/enrollment-flow'
import {
  ENROLLMENT_FORM_BODY,
  ENROLLMENT_FORM_TOKEN_PATTERN,
  buildEnrollmentFormPrefill,
  buildEnrollmentFormText,
  buildEnrollmentFormUrl,
  hashEnrollmentFormToken,
  resolveEnrollmentFormUrl,
  sanitizeEnrollmentFormData,
} from '../../lib/chatbot/enrollment-form'
import { isValidEcuadorianCedula } from '../../lib/cedula'
import {
  AUDIO_DISABLED_REPLY,
  AUDIO_PENDING_CLUB_REPLY,
  MEDIA_NOTICE_REPLY,
  buildConversationKey,
  buildMediaNoticeReply,
  humanControlUntil,
  isHumanConversationExpired,
} from '../../lib/chatbot/ingress'
import {
  buildSystemPrompt,
  generateBotReply,
  parseAiResponse,
  type BotAiContext,
} from '../../lib/chatbot/ai'
import {
  applyAdminPromotion,
  applyAdminScheduleException,
  applyAdminWeeklySchedule,
} from '../../lib/chatbot/admin-settings'
import {
  ADMIN_TOOL_DEFINITIONS,
  ADMIN_TOOL_NAMES,
  BOT_TOOL_DEFINITIONS,
  BOT_TOOL_NAMES,
  PROMOTION_OFFER_TEXT,
  buildActivePromotionsOffer,
  executeBotTool,
  executeBotToolAsync,
  type BotToolContext,
} from '../../lib/chatbot/tools'
import { appendPromotionOfferToReply, ensureInitialIntroduction } from '../../lib/chatbot/worker'
import {
  decodeAudioMarker,
  encodeAudioMarker,
  isAudioMarker,
  transcribeAudioWithGemini,
  transcribeWhatsAppAudio,
} from '../../lib/chatbot/audio'
import {
  buildBranchQuickChoice,
  buildEnrollmentFormCta,
  buildEnrollmentPaymentCta,
  buildEnrollmentStepInteractive,
  buildMainMenuInteractive,
  buildPrivacyNoticeCta,
  buildPrivacyReactivateCta,
  replyAsksForBranch,
  withInteractiveBody,
} from '../../lib/chatbot/interactive'
import { eraseLandingPrivacyResponses } from '../../lib/chatbot/privacy-erasure'
import {
  buildHandoffSummaryFallback,
  generateConversationSummary,
  generateHandoffSummary,
  parseConversationSummary,
} from '../../lib/chatbot/summary'
import { purgeExpiredConversations } from '../../lib/chatbot/purge'
import { buildHumanHandoffNotification } from '../../lib/chatbot/human-notify'
import {
  PRIVACY_DELETE_CONFIRM_PROMPT as NOTICE_DELETE_CONFIRM_PROMPT,
  PRIVACY_DELETE_REGISTERED_REPLY,
  buildPrivacyNoticeMessage,
  buildPrivacyNoticeUrl,
  classifyPrivacyConfirmation,
  hashPrivacyToken,
  isPrivacyClient,
  isPrivacyDeletionRequest,
  resolvePrivacyPortalUrl,
} from '../../lib/chatbot/privacy-notice'

const branches = [
  {
    id: 'b-centro',
    name: 'Centro',
    code: 'CENTRO',
    isMain: true,
    isActive: true,
    address: 'Av. Orillas del Zamora y Segundo Puertas Moreno, Loja',
    phone: '+593 98 523 4389',
  },
  {
    id: 'b-sur',
    name: 'Sur',
    code: 'SUR',
    isMain: false,
    isActive: true,
    address: 'Av. Pío Jaramillo Alvarado y Av. Reinaldo Espinosa, Loja',
    phone: null,
  },
  { id: 'b-jag', name: 'Jaguares', code: 'JAGUARES', isMain: false, isActive: true, address: null, phone: null },
  { id: 'b-off', name: 'Inactiva', code: 'OFF', isMain: false, isActive: false, address: null, phone: null },
]

const plans = [
  { id: 'p-centro-mensual', name: 'Mensual', price: '30', durationDays: 30, isActive: true, branchId: 'b-centro', cashbackAmount: '100' },
  { id: 'p-centro-trimestral', name: 'Trimestral', price: '75.50', durationDays: 90, isActive: true, branchId: 'b-centro', cashbackAmount: '0' },
  { id: 'p-general-anual', name: 'Anual', price: 300, durationDays: 365, isActive: true, branchId: null, cashbackAmount: '999' },
  { id: 'p-multi', name: 'Semestral', price: '160', durationDays: 180, isActive: true, branchId: 'b-centro,b-sur', cashbackAmount: '0' },
  { id: 'p-sur-mensual', name: 'Mensual', price: '35', durationDays: 30, isActive: true, branchId: 'b-sur', cashbackAmount: '0' },
  { id: 'p-inactivo', name: 'Oculto', price: '1', durationDays: 30, isActive: false, branchId: null, cashbackAmount: '0' },
  { id: 'p-otra-sede', name: 'Jaguares Mensual', price: '28', durationDays: 30, isActive: true, branchId: 'b-jag', cashbackAmount: '0' },
]

const hours = ['06:00-21:00', '06:00-21:00', '06:00-21:00', '06:00-21:00', '06:00-21:00', '07:00-14:00', '']

const settings: ChatbotSettings = {
  branches: [
    {
      branchId: 'b-centro',
      hours,
      exceptions: [{ date: '2026-12-25', closed: true, hours: '', note: 'Navidad' }],
      promotions: [
        { title: 'Semana demo', description: 'Promoción informativa de prueba', startDate: '2026-12-01', endDate: '2026-12-07', active: true },
      ],
      classes: [],
      notifyPhones: [],
      notifyStaff: [],
    },
    {
      branchId: 'b-sur',
      hours: hours.map((h) => (h ? '07:00-20:00' : '')),
      exceptions: [],
      promotions: [],
      classes: [],
      notifyPhones: [],
      notifyStaff: [],
    },
    {
      branchId: 'b-jag',
      hours: hours.map(() => ''),
      exceptions: [],
      promotions: [],
      classes: [],
      notifyPhones: [],
      notifyStaff: [],
    },
  ],
  humanNotifyPhones: [],
}

const baseCatalog = buildOfficialCatalog(plans, branches, 'USD')

const toolContext: BotToolContext = {
  tenantId: 'tenant-demo',
  now: new Date('2026-12-17T15:00:00Z'),
  catalog: baseCatalog,
  settings,
  generalInfo: {
    descripcion: 'Gimnasio en Loja con sedes Centro, Sur y UTPL.',
    servicios: ['Gimnasio y musculación', 'Bailoterapia', 'Calistenia', 'MMA'],
    instalaciones: ['Dos pisos de entrenamiento', 'Botones de asistencia para llamar entrenadores'],
    beneficios: ['Dos pases Gymbro al contratar o renovar (condiciones en recepción)'],
    faq: [{ pregunta: '¿Tienen entrenadores?', respuesta: 'Sí, se anuncia acompañamiento de entrenadores.' }],
    notas: ['La disponibilidad de disciplinas por sede debe confirmarse en recepción.'],
  },
  customer: {
    membershipActive: true,
    membershipExpiry: new Date('2026-12-31T15:00:00Z'),
    wallet: { balance: 42.5, frozen: false },
  },
}

const makeAiContext = (overrides: Partial<BotAiContext> = {}): BotAiContext => ({
  tenantName: 'Gimnasio Demo',
  catalog: baseCatalog,
  settings,
  history: [],
  message: '¿Cuánto cuesta el plan mensual en Centro?',
  toolContext,
  ...overrides,
})

test('política fija de memoria: 720 horas', () => {
  assert.equal(CHATBOT_POLICY.memoryHours, 720)
  assert.equal(CHATBOT_POLICY.memoryMs, 720 * 60 * 60 * 1000)
  assert.equal(CHATBOT_POLICY.textDebounceMs, 8000)
  assert.equal(CHATBOT_POLICY.mediaDebounceMs, 8000)
  assert.equal(CHATBOT_POLICY.maxBatchWaitMs, 12000)
})

test('catálogo oficial: solo lectura, sedes activas, multisede y sin cashback en el precio', () => {
  const catalog = buildOfficialCatalog(plans, branches, 'USD')
  assert.deepEqual(catalog.branches.map((b) => b.id), ['b-centro', 'b-sur', 'b-jag'])

  const centro = catalog.branches.find((b) => b.id === 'b-centro')!
  assert.deepEqual(centro.plans.map((p) => p.id), [
    'p-centro-mensual',
    'p-centro-trimestral',
    'p-multi',
    'p-general-anual',
  ])
  assert.equal(centro.plans[0].price, '30.00')
  assert.equal(centro.plans[1].price, '75.50')
  assert.equal('cashbackAmount' in centro.plans[0], false)

  const sur = catalog.branches.find((b) => b.id === 'b-sur')!
  assert.ok(sur.plans.some((p) => p.id === 'p-multi'))
  assert.ok(sur.plans.some((p) => p.id === 'p-sur-mensual'))
  assert.ok(!sur.plans.some((p) => p.id === 'p-centro-mensual'))

  assert.equal(planAppliesToBranch(null, 'cualquiera'), true)
  assert.equal(planAppliesToBranch('b-centro, b-sur', 'b-sur'), true)
  assert.equal(formatOfficialPrice('75.5'), '75.50')
})

test('configuración del bot: solo horarios por sede; rechaza cualquier otro campo', () => {
  const valid = validateChatbotSettings(settings, ['b-centro', 'b-sur', 'b-jag'])
  assert.equal(valid.ok, true)

  for (const forbidden of [
    { personality: 'x' },
    { instructions: 'Responde así' },
    { prices: [{ name: 'Mensual', price: 1 }] },
    { services: ['Funcional'] },
    { benefits: ['Cashback'] },
    { faq: [{ q: 'Pregunta', a: 'Respuesta' }] },
    { links: [{ label: 'Instagram', url: 'https://instagram.com' }] },
    { branches: [{ ...settings.branches[0], promoPrice: 20 }] },
    { branches: [{ ...settings.branches[0], faq: [] }] },
    { branches: [{ ...settings.branches[0], services: [] }] },
    { branches: [{ ...settings.branches[0], links: [] }] },
  ]) {
    const result = validateChatbotSettings({ ...settings, ...forbidden } as unknown)
    assert.equal(result.ok, false)
  }

  const badHours = validateChatbotSettings({
    branches: [{ ...settings.branches[0], hours: ['21:00-06:00', ...hours.slice(1)] }],
  })
  assert.equal(badHours.ok, false)

  const badHourType = validateChatbotSettings({
    branches: [{ ...settings.branches[0], hours: [123, ...hours.slice(1)] as unknown as string[] }],
  })
  assert.equal(badHourType.ok, false)

  const openException = validateChatbotSettings({
    branches: [{
      ...settings.branches[0],
      exceptions: [{ date: '2026-12-24', closed: false, hours: '09:00-14:00', note: 'Horario especial' }],
    }],
  })
  assert.equal(openException.ok, true)
  if (openException.ok) {
    assert.equal(openException.value.branches[0].exceptions[0].hours, '09:00-14:00')
  }

  const invalidExceptions = [
    [{ date: '2026-12-25', closed: true, hours: '', note: '' }, { date: '2026-12-25', closed: true, hours: '', note: '' }],
    [{ date: '2026-02-31', closed: true, hours: '', note: '' }],
    [{ date: '2026-12-25', closed: true, hours: '09:00-14:00', note: '' }],
    [{ date: '2026-12-25', closed: false, hours: '', note: '' }],
    [{ date: '2026-12-25', closed: false, hours: '14:00-09:00', note: '' }],
  ]
  for (const exceptions of invalidExceptions) {
    const result = validateChatbotSettings({ branches: [{ ...settings.branches[0], exceptions }] })
    assert.equal(result.ok, false)
  }

  const invalidPromotions = [
    [{ title: '', description: 'x', startDate: '2026-12-01', endDate: '2026-12-07', active: true }],
    [{ title: 'Promo', description: 'x', startDate: '2026-12-08', endDate: '2026-12-07', active: true }],
    [{ title: 'Promo', description: 'x', startDate: '2026-13-01', endDate: '2026-12-07', active: true }],
    [{ title: 'Promo', description: 'x', startDate: '2026-12-01', endDate: '2026-12-07', active: 'sí' }],
  ]
  for (const promotions of invalidPromotions) {
    const result = validateChatbotSettings({ branches: [{ ...settings.branches[0], promotions }] } as unknown)
    assert.equal(result.ok, false)
  }

  const duplicateBranch = validateChatbotSettings({
    branches: [settings.branches[0], settings.branches[0]],
  })
  assert.equal(duplicateBranch.ok, false)

  const unknownBranch = validateChatbotSettings(settings, ['b-centro', 'b-sur'])
  assert.equal(unknownBranch.ok, false)

  const withClasses = validateChatbotSettings({
    branches: [
      {
        ...settings.branches[0],
        classes: [
          { name: 'MMA', days: [0, 1, 2, 3, 4], hours: '16:00-17:00, 17:00-18:00', note: '' },
          { name: 'Bailoterapia', days: [0, 2, 4], hours: '07:00-08:00', note: '' },
        ],
      },
    ],
  })
  assert.equal(withClasses.ok, true)
  if (withClasses.ok) {
    assert.equal(withClasses.value.branches[0].classes.length, 2)
  }
  for (const badClasses of [
    [{ name: '', days: [0], hours: '07:00-08:00', note: '' }],
    [{ name: 'MMA', days: [], hours: '16:00-17:00', note: '' }],
    [{ name: 'MMA', days: [0], hours: '25:00-26:00', note: '' }],
    [{ name: 'MMA', days: [7], hours: '16:00-17:00', note: '' }],
  ]) {
    const result = validateChatbotSettings({
      branches: [{ ...settings.branches[0], classes: badClasses }],
    } as unknown)
    assert.equal(result.ok, false)
  }

  const update = parseChatbotSettingsUpdate({ version: 0, ...settings }, ['b-centro', 'b-sur', 'b-jag'])
  assert.equal(update.ok, true)
  if (update.ok) {
    assert.equal(update.value.expectedVersion, 0)
    assert.equal(update.value.settings.branches.length, 3)
  }

  const updateWithPrice = parseChatbotSettingsUpdate({ version: 0, ...settings, planPrice: 30 } as unknown, ['b-centro', 'b-sur', 'b-jag'])
  assert.equal(updateWithPrice.ok, false)

  assert.deepEqual(DEFAULT_CHATBOT_SETTINGS.branches, [])

  // Números de aviso a humanos: normaliza, deduplica y rechaza inválidos.
  const notifyOk = validateChatbotSettings({
    branches: settings.branches,
    humanNotifyPhones: ['593963410409', '593 963 410 409', '+593 99 999 9999'],
  })
  assert.equal(notifyOk.ok, true)
  if (notifyOk.ok) {
    assert.deepEqual(notifyOk.value.humanNotifyPhones, ['593963410409', '593999999999'])
  }
  const notifyBad = validateChatbotSettings({
    branches: settings.branches,
    humanNotifyPhones: ['abc'],
  })
  assert.equal(notifyBad.ok, false)

  // Números de aviso por sede: si la sede tiene propios, se usan solo esos; si no, los generales.
  const branchNotify = validateChatbotSettings({
    branches: [{ ...settings.branches[0], notifyPhones: ['593967491847'] }, ...settings.branches.slice(1)],
    humanNotifyPhones: ['593963410409'],
  })
  assert.equal(branchNotify.ok, true)
  if (branchNotify.ok) {
    assert.deepEqual(branchNotify.value.branches[0].notifyPhones, ['593967491847'])
    assert.deepEqual(resolveNotifyPhonesForBranch(branchNotify.value, 'b-centro'), ['593967491847'])
    assert.deepEqual(resolveNotifyPhonesForBranch(branchNotify.value, 'b-sur'), ['593963410409'])
  }
  assert.equal(detectBranchInText(baseCatalog.branches, 'Sede Sur')?.name, 'Sur')
  assert.equal(detectBranchInText(baseCatalog.branches, 'la técnica')?.name, 'Jaguares')
  assert.equal(detectBranchInText(baseCatalog.branches, 'quiero info')?.name, undefined)

  // Recepcionistas con turno (hora Ecuador): solo recibe quien está de turno ahora.
  const withStaff = validateChatbotSettings({
    branches: [
      {
        ...settings.branches[0],
        notifyStaff: [
          { id: 's1', name: 'Juan', phone: '593967491847', days: [0, 1, 2, 3, 4], start: '05:00', end: '13:00', active: true },
          { id: 's2', name: 'Ana', phone: '593963410409', days: [0, 1, 2, 3, 4], start: '13:00', end: '22:00', active: true },
        ],
      },
      ...settings.branches.slice(1),
    ],
    humanNotifyPhones: ['593985234389'],
  })
  assert.equal(withStaff.ok, true)
  if (withStaff.ok) {
    // Lunes 10:00 y 15:00 hora Ecuador (UTC-5)
    assert.deepEqual(resolveNotifyRecipients(withStaff.value, 'b-centro', new Date('2027-01-04T15:00:00Z')), [
      { phone: '593967491847', name: 'Juan' },
    ])
    assert.deepEqual(resolveNotifyRecipients(withStaff.value, 'b-centro', new Date('2027-01-04T20:00:00Z')), [
      { phone: '593963410409', name: 'Ana' },
    ])
    // Fuera de turno y sin números propios de sede: usa los generales.
    assert.deepEqual(resolveNotifyRecipients(withStaff.value, 'b-centro', new Date('2027-01-05T04:00:00Z')), [
      { phone: '593985234389', name: null },
    ])
  }
})

test('número autorizado: whitelist, comandos /corregir /correcciones /borrar y límites', async () => {
  assert.deepEqual(parseAdminCommand('/Corregir   Si preguntan por sauna, responde que no hay.'), {
    kind: 'add_correction',
    text: 'Si preguntan por sauna, responde que no hay.',
  })
  assert.deepEqual(parseAdminCommand('/correcciones'), { kind: 'list_corrections' })
  assert.deepEqual(parseAdminCommand('/borrar #AbC12345'), { kind: 'delete_correction', id: 'AbC12345' })
  assert.deepEqual(parseAdminCommand('/ayuda'), { kind: 'help' })
  assert.equal(parseAdminCommand('/reset'), null)
  assert.equal(parseAdminCommand('hola'), null)

  const validPhones = validateAdminPhones(['593 963 410 409', '593963410409', '+593 99 999 9999'])
  assert.equal(validPhones.ok, true)
  if (validPhones.ok) {
    assert.deepEqual(validPhones.value, ['593963410409', '593999999999'])
  }
  assert.equal(validateAdminPhones(['abc']).ok, false)

  // El número autorizado que ya es cliente con cédula no omite el aviso de privacidad.
  assert.equal(adminPhoneSkipsPrivacyGate(true, { cedula: '1105106866' }), false)
  assert.equal(adminPhoneSkipsPrivacyGate(true, { cedula: '1105-106-866' }), false)
  assert.equal(adminPhoneSkipsPrivacyGate(true, { cedula: null }), true)
  assert.equal(adminPhoneSkipsPrivacyGate(true, null), true)
  assert.equal(adminPhoneSkipsPrivacyGate(false, { cedula: '1105106866' }), false)

  const rows: Array<{ id: string; tenantId: string; text: string }> = []
  const fakeDb = {
    chatbotCorrection: {
      count: async ({ where }: any) => rows.filter((row) => row.tenantId === where.tenantId).length,
      create: async ({ data }: any) => {
        rows.push({ id: data.id, tenantId: data.tenantId, text: data.text })
        return { id: data.id }
      },
      findMany: async ({ where }: any) =>
        rows
          .filter(
            (row) =>
              row.tenantId === where.tenantId &&
              (!where.id?.startsWith || row.id.startsWith(where.id.startsWith))
          )
          .map((row) => ({ id: row.id, text: row.text })),
      deleteMany: async ({ where }: any) => {
        const before = rows.length
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          if (rows[index].tenantId === where.tenantId && rows[index].id === where.id) rows.splice(index, 1)
        }
        return { count: before - rows.length }
      },
    },
  } as unknown as Parameters<typeof executeAdminCommand>[0]['db']

  const saved = await executeAdminCommand({
    db: fakeDb,
    tenantId: 't1',
    command: { kind: 'add_correction', text: 'Si preguntan por sauna, responde que no contamos con sauna.' },
    now: new Date(),
  })
  assert.equal(saved.status, 'admin_correction_saved')
  assert.match(saved.reply, /Corrección guardada \(#/)
  assert.equal(saved.audit?.action, 'CHATBOT_CORRECTION_SAVE')
  assert.equal(rows.length, 1)

  const shortId = rows[0].id.slice(0, 8)
  const listed = await executeAdminCommand({
    db: fakeDb,
    tenantId: 't1',
    command: { kind: 'list_corrections' },
    now: new Date(),
  })
  assert.match(listed.reply, new RegExp(shortId))
  assert.match(listed.reply, /sauna/)

  const otherTenant = await executeAdminCommand({
    db: fakeDb,
    tenantId: 't2',
    command: { kind: 'list_corrections' },
    now: new Date(),
  })
  assert.match(otherTenant.reply, /No hay correcciones/)

  const deleted = await executeAdminCommand({
    db: fakeDb,
    tenantId: 't1',
    command: { kind: 'delete_correction', id: shortId },
    now: new Date(),
  })
  assert.equal(deleted.status, 'admin_correction_deleted')
  assert.equal(deleted.audit?.action, 'CHATBOT_CORRECTION_DELETE')
  assert.equal(rows.length, 0)

  const empty = await executeAdminCommand({
    db: fakeDb,
    tenantId: 't1',
    command: { kind: 'add_correction', text: '   ' },
    now: new Date(),
  })
  assert.equal(empty.status, 'admin_usage')

  const tooLong = await executeAdminCommand({
    db: fakeDb,
    tenantId: 't1',
    command: { kind: 'add_correction', text: 'a'.repeat(MAX_CORRECTION_LENGTH + 1) },
    now: new Date(),
  })
  assert.equal(tooLong.status, 'admin_rejected')
})

test('pre-inscripción: flujo guiado, cédula ecuatoriana y planes UNL/UTPL solo en caja', async () => {
  assert.equal(isValidEcuadorianCedula('1102030408'), true)
  assert.equal(isValidEcuadorianCedula('1102030409'), false)
  assert.equal(isValidEcuadorianCedula('0012345678'), false)
  assert.equal(isValidEcuadorianCedula('110203040'), false)

  assert.equal(isInPersonOnlyPlan('Plan UNL'), true)
  assert.equal(isInPersonOnlyPlan('Plan UTPL'), true)
  assert.equal(isInPersonOnlyPlan('Plan Estudiante 3 sedes'), false)
  assert.equal(isInPersonOnlyPlan('Mensualidad Estándar'), false)

  const centro = baseCatalog.branches.find((branch) => branch.name === 'Centro')!
  assert.equal(resolveEnrollmentBranch(baseCatalog, 'Centro')?.name, 'Centro')
  assert.equal(resolveEnrollmentBranch(baseCatalog, '1')?.name, 'Centro')
  assert.equal(resolveEnrollmentBranch(baseCatalog, 'sede inexistente'), null)
  assert.equal(resolveEnrollmentBranch(baseCatalog, 'la técnica')?.name, 'Jaguares')
  assert.equal(resolveEnrollmentBranch(baseCatalog, 'soy de la Marista')?.name, 'Jaguares')
  assert.equal(resolveEnrollmentBranch(baseCatalog, 'la Nacional')?.name, 'Sur')
  assert.equal(resolveEnrollmentBranch(baseCatalog, 'la Nasa')?.name, 'Sur')
  assert.equal(resolveEnrollmentBranch(baseCatalog, 'Universidad Nacional de Loja')?.name, 'Sur')
  assert.equal(resolveEnrollmentBranch(baseCatalog, 'la técnica y la nacional'), null)
  assert.equal(matchEnrollmentPlan(centro, '1')?.id, centro.plans[0].id)
  assert.equal(matchEnrollmentPlan(centro, 'mensual')?.id, 'p-centro-mensual')
  assert.equal(normalizeEnrollmentPersonName('Juan Carlos'), 'Juan Carlos')
  assert.equal(normalizeEnrollmentPersonName('Juan'), null)
  assert.equal(normalizeEnrollmentPersonName('Juan 123'), null)
  assert.deepEqual(parseFullEnrollmentName('Cristhopher Abel Reyes Pardo'), {
    nombres: 'Cristhopher Abel',
    apellidos: 'Reyes Pardo',
  })
  assert.deepEqual(parseFullEnrollmentName('Cristhopher Abel, Reyes Pardo'), {
    nombres: 'Cristhopher Abel',
    apellidos: 'Reyes Pardo',
  })
  assert.deepEqual(parseFullEnrollmentName('me llamo Cristhopher Abel Reyes Pardo'), {
    nombres: 'Cristhopher Abel',
    apellidos: 'Reyes Pardo',
  })
  assert.equal(parseFullEnrollmentName('Juan Carlos'), null)
  assert.equal(parseFullEnrollmentName('Juan Carlos Pérez'), null)
  assert.equal(parseEnrollmentPayment('1'), 'CASH')
  assert.equal(parseEnrollmentPayment('efectivo en caja'), 'CASH')
  assert.equal(parseEnrollmentPayment('2'), 'TRANSFER')
  assert.equal(parseEnrollmentPayment('transferencia con captura'), 'TRANSFER')
  assert.equal(matchEnrollmentBank('1', 'Centro')?.name, 'Banco de Loja')
  assert.equal(matchEnrollmentBank('banco de pichincha', 'Centro')?.id, 'pichincha')
  assert.equal(matchEnrollmentBank('2', 'Centro')?.name, 'Banco de Pichincha')
  assert.equal(matchEnrollmentBank('otro banco', 'Centro'), null)

  // Datos bancarios por sede: Centro usa TITANUS FITNESS; Sur y Jaguares/UTPL usan LINE FIT.
  const centroBanks = getEnrollmentBanks('Centro')
  assert.equal(centroBanks[0].accountNumber, '2903399921')
  assert.equal(centroBanks[1].accountNumber, '2100320792')
  assert.equal(centroBanks[0].holder, 'TITANUS FITNESS')
  assert.equal(centroBanks[0].taxId, '1191795615001')
  for (const sede of ['Sur', 'UTPL', 'Jaguares']) {
    const bankBanks = getEnrollmentBanks(sede)
    assert.equal(bankBanks[0].accountNumber, '2904256397')
    assert.equal(bankBanks[1].accountNumber, '2100321037')
    assert.equal(bankBanks[0].holder, 'LINE FIT')
    assert.equal(bankBanks[0].taxId, '1191797407001')
    assert.match(buildEnrollmentBankDataMessage(bankBanks[0]), /LINE FIT/)
    assert.match(buildEnrollmentBankDataMessage(bankBanks[0]), /1191797407001/)
  }
  // Solo Banco de Loja lleva el link fijo de Ahorita; Pichincha solo datos de su cuenta.
  assert.ok(buildEnrollmentBankDataMessage(centroBanks[0]).includes(ENROLLMENT_AHORITA_PAYMENT_URL))
  assert.equal(buildEnrollmentBankDataMessage(centroBanks[1]).includes(ENROLLMENT_AHORITA_PAYMENT_URL), false)
  assert.match(buildEnrollmentBankDataMessage(centroBanks[1]), /Datos para transferir al Banco de Pichincha/)
  assert.match(buildEnrollmentBankDataMessage(centroBanks[1]), /2100320792/)
  assert.equal(isAhoritaBankName('Banco de Loja'), true)
  assert.equal(isAhoritaBankName('Banco de Pichincha'), false)
  assert.equal(isAhoritaBankName(null), false)
  // Pichincha en Sur/UTPL usa la cuenta de LINE FIT, sin link de Ahorita.
  const surBanks = getEnrollmentBanks('Sur')
  assert.match(buildEnrollmentBankDataMessage(surBanks[1]), /LINE FIT/)
  assert.match(buildEnrollmentBankDataMessage(surBanks[1]), /2100321037/)
  assert.equal(buildEnrollmentBankDataMessage(surBanks[1]).includes(ENROLLMENT_AHORITA_PAYMENT_URL), false)

  const startWithSede = executeBotTool('iniciar_inscripcion', { sede: 'Centro' }, toolContext)
  assert.equal(startWithSede.ok, true)
  assert.equal(startWithSede.enrollmentStart?.branchName, 'Centro')
  assert.match(startWithSede.directReply ?? '', /planes disponibles en Centro/)
  const startWithoutSede = executeBotTool('iniciar_inscripcion', {}, toolContext)
  assert.equal(startWithoutSede.enrollmentStart?.branchId, null)
  assert.match(startWithoutSede.directReply ?? '', /En qué sede quieres inscribirte/)

  const drafts: Array<Record<string, any>> = []
  const requests: Array<Record<string, any>> = []
  const fakeDb = {
    chatbotEnrollmentDraft: {
      update: async ({ where, data }: any) => {
        const key = where.tenantId_conversationKey
        const index = drafts.findIndex(
          (item) => item.tenantId === key.tenantId && item.conversationKey === key.conversationKey
        )
        if (index >= 0) drafts[index] = { ...drafts[index], ...data }
        return drafts[index]
      },
      deleteMany: async ({ where }: any) => {
        for (let index = drafts.length - 1; index >= 0; index -= 1) {
          if (drafts[index].tenantId === where.tenantId && drafts[index].conversationKey === where.conversationKey) {
            drafts.splice(index, 1)
          }
        }
        return { count: 1 }
      },
    },
    chatbotEnrollmentRequest: {
      create: async ({ data }: any) => {
        const id = `req-${requests.length + 1}`
        requests.push({ ...data, id })
        return { id }
      },
    },
  } as unknown as Parameters<typeof processEnrollmentMessage>[0]['db']

  const baseDraft = {
    tenantId: 'tenant-demo',
    instanceName: 'inst-demo',
    conversationKey: 'ck-demo',
    step: 'SEDE',
    branchId: null,
    branchName: null,
    planId: null,
    planName: null,
    planPrice: null,
    planDurationDays: null,
    nombres: null,
    apellidos: null,
    cedula: null,
    paymentMethod: null,
  }
  const prefilledStart = buildEnrollmentStart({
    catalog: baseCatalog,
    sede: 'Centro',
    plan: 'mensual',
    nombres: 'Juan Carlos',
    apellidos: 'Pérez Gómez',
  })
  assert.equal(prefilledStart.kind, 'start')
  if (prefilledStart.kind === 'start') {
    assert.equal(prefilledStart.start.step, 'CEDULA')
    assert.equal(prefilledStart.start.planId, 'p-centro-mensual')
    assert.equal(prefilledStart.start.nombres, 'Juan Carlos')
    assert.equal(prefilledStart.start.apellidos, 'Pérez Gómez')
    assert.match(prefilledStart.reply, /cédula ecuatoriana/)
  }
  const planOnlyStart = buildEnrollmentStart({ catalog: baseCatalog, sede: 'Centro', plan: 'mensual' })
  assert.equal(planOnlyStart.kind, 'start')
  if (planOnlyStart.kind === 'start') {
    assert.equal(planOnlyStart.start.step, 'NOMBRES')
  }
  const described = describeEnrollmentDraft({
    step: 'CEDULA',
    branchId: 'b-centro',
    branchName: 'Centro',
    planId: 'p-centro-mensual',
    planName: 'Mensual',
    planPrice: '30.00',
    planDurationDays: 30,
    nombres: 'Juan Carlos',
    apellidos: 'Pérez Gómez',
    cedula: '1102030408',
    paymentMethod: null,
  })
  assert.equal(described.includes('1102030408'), false)
  assert.match(described, /cédula: recibida/)
  assert.match(described, /sede: Centro/)

  drafts.push({ ...baseDraft })
  const syncCalls: Array<Record<string, any>> = []
  const run = (message: string, catalog = baseCatalog, extra: Record<string, unknown> = {}) => {
    const draft = drafts.find((item) => item.conversationKey === 'ck-demo')
    return processEnrollmentMessage({
      db: fakeDb,
      tenantId: 'tenant-demo',
      instanceName: 'inst-demo',
      conversationKey: 'ck-demo',
      phone: '593900000000',
      draft: draft as any,
      message,
      catalog,
      ...extra,
    })
  }

  // Duda fuera del paso: no captura nada y devuelve control a la IA con el paso pendiente.
  const offTopicSede = await run('¿Cuánto cuesta el plan?')
  assert.equal(offTopicSede.kind, 'help')
  if (offTopicSede.kind === 'help') {
    assert.equal(offTopicSede.step, 'SEDE')
    assert.match(offTopicSede.prompt, /En qué sede quieres inscribirte/)
  }
  assert.equal(drafts[0].step, 'SEDE')

  const stepSede = await run('Centro')
  assert.equal(stepSede.kind, 'continue')
  assert.match(stepSede.reply, /planes disponibles en Centro/)
  assert.equal(drafts[0].step, 'PLAN')

  const stepPlan = await run('mensual')
  assert.equal(stepPlan.kind, 'continue')
  assert.match(stepPlan.reply, /2 nombres/)
  assert.equal(drafts[0].step, 'NOMBRES')
  assert.equal(drafts[0].planName, 'Mensual')

  const confusedNames = await run('no entendí')
  assert.equal(confusedNames.kind, 'help')
  if (confusedNames.kind === 'help') {
    assert.equal(confusedNames.step, 'NOMBRES')
    assert.match(confusedNames.prompt, /2 nombres/)
  }
  assert.equal(drafts[0].step, 'NOMBRES')
  assert.equal(drafts[0].nombres, null)

  await run('Juan Carlos')
  assert.equal(drafts[0].step, 'APELLIDOS')
  await run('Pérez Gómez')
  assert.equal(drafts[0].step, 'CEDULA')

  const invalidCedula = await run('12345')
  assert.equal(invalidCedula.kind, 'continue')
  assert.match(invalidCedula.reply, /no es válida/)
  assert.equal(drafts[0].step, 'CEDULA')
  assert.equal(drafts[0].cedula, null)

  // Duda en paso de cédula: no lleva dígitos, la IA puede responder sin recibir la cédula.
  const confusedCedula = await run('no entendí')
  assert.equal(confusedCedula.kind, 'help')
  if (confusedCedula.kind === 'help') {
    assert.equal(confusedCedula.step, 'CEDULA')
    assert.match(confusedCedula.prompt, /cédula ecuatoriana/)
  }
  assert.equal(drafts[0].step, 'CEDULA')
  assert.equal(drafts[0].cedula, null)

  const validCedula = await run('1102030408')
  assert.equal(validCedula.kind, 'continue')
  assert.match(validCedula.reply, /Transferencia/)
  assert.equal(drafts[0].step, 'PAGO')
  assert.equal(drafts[0].cedula, '1102030408')

  const chooseTransfer = await run('2')
  assert.equal(chooseTransfer.kind, 'continue')
  if (chooseTransfer.kind === 'continue') {
    assert.match(chooseTransfer.reply, /Banco de Loja/)
    assert.match(chooseTransfer.reply, /Banco de Pichincha/)
  }
  assert.equal(drafts[0].step, 'BANCO')
  assert.equal(drafts[0].paymentMethod, 'TRANSFER')
  assert.equal(requests.length, 0)
  assert.equal(syncCalls.length, 0)

  const badBank = await run('3')
  assert.equal(badBank.kind, 'help')
  if (badBank.kind === 'help') {
    assert.equal(badBank.step, 'BANCO')
    assert.match(badBank.prompt, /Banco de Loja/)
  }
  assert.equal(drafts[0].step, 'BANCO')

  const chooseBank = await run('Banco de Loja')
  assert.equal(chooseBank.kind, 'continue')
  if (chooseBank.kind === 'continue') {
    assert.match(chooseBank.reply, /Datos para transferir al Banco de Loja/)
    assert.match(chooseBank.reply, /Titular:/)
    assert.match(chooseBank.reply, /Cuenta corriente: 2903399921/)
    assert.match(chooseBank.reply, /captura o comprobante/)
  }
  assert.equal(drafts[0].step, 'CAPTURA')

  // Mientras espera la captura, una duda se responde con IA y se recuerda el paso pendiente.
  const waitingQuestion = await run('¿A qué hora puedo ir?')
  assert.equal(waitingQuestion.kind, 'help')
  if (waitingQuestion.kind === 'help') {
    assert.equal(waitingQuestion.step, 'CAPTURA')
    assert.match(waitingQuestion.prompt, /captura o comprobante/)
  }
  assert.equal(drafts[0].step, 'CAPTURA')
  assert.equal(requests.length, 0)

  const captured = await run(ENROLLMENT_CAPTURE_MARKER, baseCatalog, {
    syncCustomer: async (data: Record<string, any>) => {
      syncCalls.push(data)
      return { ok: true }
    },
  })
  assert.equal(captured.kind, 'handoff')
  if (captured.kind === 'handoff') {
    assert.match(captured.reply, /Muchas gracias/)
    assert.match(captured.reply, /derivamos con recepción/)
    assert.match(captured.handoffSummary, /comprobante de transferencia/)
    assert.match(captured.handoffSummary, /1102030408/)
    assert.match(captured.handoffSummary, /Banco: Banco de Loja/)
  }
  assert.equal(requests.length, 1)
  assert.equal(requests[0].cedula, '1102030408')
  assert.equal(requests[0].paymentMethod, 'TRANSFER')
  assert.equal(requests[0].planId, 'p-centro-mensual')
  assert.equal(drafts.length, 0)
  assert.equal(syncCalls.length, 1)
  assert.equal(syncCalls[0].nombres, 'Juan Carlos')
  assert.equal(syncCalls[0].apellidos, 'Pérez Gómez')
  assert.equal(syncCalls[0].cedula, '1102030408')
  assert.equal(syncCalls[0].phone, '593900000000')

  // Efectivo: registra la solicitud y avisa a recepción sin bloquear la conversación.
  drafts.push({
    ...baseDraft,
    step: 'PAGO',
    branchId: 'b-centro',
    branchName: 'Centro',
    planId: 'p-centro-mensual',
    planName: 'Mensual',
    planPrice: '30.00',
    planDurationDays: 30,
    nombres: 'Juan Carlos',
    apellidos: 'Pérez Gómez',
    cedula: '1102030408',
  })
  const cashDone = await run('1', baseCatalog, {
    syncCustomer: async () => ({ ok: true }),
  })
  assert.equal(cashDone.kind, 'registered')
  if (cashDone.kind === 'registered') {
    assert.match(cashDone.reply, /Registramos tu solicitud de pre-inscripción/)
    assert.match(cashDone.reply, /te esperamos en recepción/)
    assert.match(cashDone.reply, /reconocimiento facial/)
    assert.match(cashDone.handoffSummary, /Pre-inscripción registrada/)
    assert.match(cashDone.handoffSummary, /1102030408/)
  }
  assert.equal(requests.length, 2)
  assert.equal(requests[1].paymentMethod, 'CASH')
  assert.equal(drafts.length, 0)

  const unlCatalog = buildOfficialCatalog(
    [
      ...plans,
      { id: 'p-unl', name: 'Plan UNL', price: '25', durationDays: 30, isActive: true, branchId: 'b-centro', cashbackAmount: '0' },
      { id: 'p-utpl', name: 'Plan UTPL', price: '27', durationDays: 30, isActive: true, branchId: 'b-centro', cashbackAmount: '0' },
      { id: 'p-est', name: 'Plan Estudiante 3 sedes', price: '35', durationDays: 30, isActive: true, branchId: null, cashbackAmount: '0' },
    ],
    branches,
    'USD'
  )
  const centroWithStudentPlans = unlCatalog.branches.find((branch) => branch.name === 'Centro')!
  assert.equal(matchEnrollmentPlan(centroWithStudentPlans, 'el plan de la técnica')?.id, 'p-utpl')
  assert.equal(matchEnrollmentPlan(centroWithStudentPlans, 'el de la Nacional')?.id, 'p-unl')
  drafts.push({ ...baseDraft, step: 'PLAN', branchId: 'b-centro', branchName: 'Centro' })
  const blocked = await run('Plan UNL', unlCatalog)
  assert.equal(blocked.kind, 'handoff')
  if (blocked.kind === 'handoff') {
    assert.match(blocked.reply, /solo se inscribe en caja/)
    assert.equal(blocked.incidentReason, 'preinscripcion_plan_caja')
  }
  assert.equal(requests.length, 2)
  assert.equal(drafts.length, 0)

  // Si el cliente ya dio nombres y apellidos antes (historial), al elegir plan no se vuelven a pedir.
  drafts.push({
    ...baseDraft,
    step: 'PLAN',
    branchId: 'b-centro',
    branchName: 'Centro',
    nombres: 'Juan Carlos',
    apellidos: 'Pérez Gómez',
  })
  const skipNames = await run('mensual')
  assert.equal(skipNames.kind, 'continue')
  assert.match(skipNames.reply, /cédula ecuatoriana/)
  assert.equal(drafts[0].step, 'CEDULA')
  drafts.length = 0

  const blockedFromStart = buildEnrollmentStart({ catalog: unlCatalog, sede: 'Centro', plan: 'Plan UNL' })
  assert.equal(blockedFromStart.kind, 'blocked')
  if (blockedFromStart.kind === 'blocked') {
    assert.match(blockedFromStart.reply, /solo se inscribe en caja/)
    assert.equal(blockedFromStart.handoffSummary.includes('1102030408'), false)
  }
  const blockedTool = executeBotTool(
    'iniciar_inscripcion',
    { sede: 'Centro', plan: 'Plan UNL' },
    { ...toolContext, catalog: unlCatalog }
  )
  assert.equal(blockedTool.handoff, true)
  assert.equal(blockedTool.controlMode, 'HUMAN')
  assert.match(blockedTool.handoffSummary ?? '', /solo se inscribe en caja/)
  const prefilledTool = executeBotTool(
    'iniciar_inscripcion',
    { sede: 'Centro', plan: 'mensual', nombres: 'Juan Carlos', apellidos: 'Pérez Gómez' },
    toolContext
  )
  assert.equal(prefilledTool.enrollmentStart?.step, 'CEDULA')
  assert.equal(prefilledTool.enrollmentStart?.planId, 'p-centro-mensual')
  assert.equal(prefilledTool.enrollmentStart?.nombres, 'Juan Carlos')
  assert.match(prefilledTool.directReply ?? '', /cédula ecuatoriana/)

  // Cédula que ya pertenece a otro Customer de la empresa: no continúa, deriva a recepción.
  drafts.push({
    ...baseDraft,
    step: 'CEDULA',
    branchId: 'b-centro',
    branchName: 'Centro',
    planId: 'p-centro-mensual',
    planName: 'Mensual',
    planPrice: '30.00',
    planDurationDays: 30,
    nombres: 'Juan Carlos',
    apellidos: 'Pérez Gómez',
  })
  const duplicate = await run('1102030408', baseCatalog, {
    isCedulaTakenByOther: async () => true,
  })
  assert.equal(duplicate.kind, 'handoff')
  if (duplicate.kind === 'handoff') {
    assert.equal(duplicate.incidentReason, 'preinscripcion_cedula_duplicada')
    assert.match(duplicate.reply, /ya está registrada con otro número/)
  }
  assert.equal(drafts.length, 0)
})

test('pre-inscripción de plan de pareja: pide datos de las dos personas una por una', async () => {
  const coupleCatalog = buildOfficialCatalog(
    [
      ...plans,
      {
        id: 'p-pareja-centro',
        name: 'Plan de pareja',
        price: '55',
        durationDays: 30,
        isActive: true,
        branchId: 'b-centro',
      },
    ],
    branches,
    'USD'
  )
  const drafts: Array<Record<string, any>> = []
  const requests: Array<Record<string, any>> = []
  const fakeDb = {
    chatbotEnrollmentDraft: {
      update: async ({ where, data }: any) => {
        const key = where.tenantId_conversationKey
        const index = drafts.findIndex(
          (item) => item.tenantId === key.tenantId && item.conversationKey === key.conversationKey
        )
        if (index >= 0) drafts[index] = { ...drafts[index], ...data }
        return drafts[index]
      },
      deleteMany: async ({ where }: any) => {
        for (let index = drafts.length - 1; index >= 0; index -= 1) {
          if (drafts[index].tenantId === where.tenantId && drafts[index].conversationKey === where.conversationKey) {
            drafts.splice(index, 1)
          }
        }
        return { count: 1 }
      },
    },
    chatbotEnrollmentRequest: {
      create: async ({ data }: any) => {
        const id = `req-${requests.length + 1}`
        requests.push({ ...data, id })
        return { id }
      },
    },
  } as unknown as Parameters<typeof processEnrollmentMessage>[0]['db']

  drafts.push({
    tenantId: 'tenant-demo',
    instanceName: 'inst-demo',
    conversationKey: 'ck-pareja',
    step: 'SEDE',
    branchId: null,
    branchName: null,
    planId: null,
    planName: null,
    planPrice: null,
    planDurationDays: null,
    nombres: null,
    apellidos: null,
    cedula: null,
    partnerNombres: null,
    partnerApellidos: null,
    partnerCedula: null,
    paymentMethod: null,
  })
  const run = (message: string) =>
    processEnrollmentMessage({
      db: fakeDb,
      tenantId: 'tenant-demo',
      instanceName: 'inst-demo',
      conversationKey: 'ck-pareja',
      phone: '593900000000',
      draft: drafts[0] as any,
      message,
      catalog: coupleCatalog,
    })

  const sede = await run('Centro')
  assert.equal(sede.kind, 'continue')
  assert.match(sede.reply, /Plan de pareja/)
  assert.equal(drafts[0].step, 'PLAN')

  await run('Plan de pareja')
  assert.equal(drafts[0].step, 'NOMBRES')

  // Nombre completo (2 nombres + 2 apellidos) en un solo mensaje.
  const fullFirstPerson = await run('Cristhopher Abel Reyes Pardo')
  assert.equal(fullFirstPerson.kind, 'continue')
  assert.match(fullFirstPerson.reply, /cédula ecuatoriana/)
  assert.equal(drafts[0].step, 'CEDULA')
  assert.equal(drafts[0].nombres, 'Cristhopher Abel')
  assert.equal(drafts[0].apellidos, 'Reyes Pardo')

  const firstCedula = await run('1102030408')
  assert.equal(firstCedula.kind, 'continue')
  assert.match(firstCedula.reply, /segunda persona/)
  assert.match(firstCedula.reply, /2 nombres/)
  assert.equal(drafts[0].step, 'PAREJA_NOMBRES')

  // Segunda persona: nombre completo con coma en un solo mensaje.
  const fullPartner = await run('María Fernanda, López Torres')
  assert.equal(fullPartner.kind, 'continue')
  assert.match(fullPartner.reply, /segunda persona/)
  assert.equal(drafts[0].step, 'PAREJA_CEDULA')
  assert.equal(drafts[0].partnerNombres, 'María Fernanda')
  assert.equal(drafts[0].partnerApellidos, 'López Torres')

  const sameCedula = await run('1102030408')
  assert.equal(sameCedula.kind, 'continue')
  assert.match(sameCedula.reply, /no puede ser la misma que la primera/)
  assert.equal(drafts[0].step, 'PAREJA_CEDULA')

  const secondCedula = await run('1105106866')
  assert.equal(secondCedula.kind, 'continue')
  assert.match(secondCedula.reply, /Efectivo en caja/)
  assert.equal(drafts[0].step, 'PAGO')
  assert.equal(drafts[0].partnerCedula, '1105106866')

  const finished = await run('1')
  assert.equal(finished.kind, 'registered')
  if (finished.kind === 'registered') {
    assert.match(finished.reply, /Persona 2: María Fernanda López Torres/)
    assert.match(finished.handoffSummary, /Persona 2: María Fernanda López Torres/)
    assert.match(finished.handoffSummary, /1102030408/)
    assert.match(finished.handoffSummary, /1105106866/)
  }
  assert.equal(requests.length, 1)
  assert.equal(requests[0].nombres, 'Cristhopher Abel')
  assert.equal(requests[0].apellidos, 'Reyes Pardo')
  assert.equal(requests[0].partnerNombres, 'María Fernanda')
  assert.equal(requests[0].partnerApellidos, 'López Torres')
  assert.equal(requests[0].partnerCedula, '1105106866')
  assert.equal(requests[0].paymentMethod, 'CASH')
  assert.equal(drafts.length, 0)
})

test('aviso a humanos: mensaje de notificación para números internos', () => {
  const human = buildHumanHandoffNotification({
    tenantName: 'Titanus Gym',
    mode: 'HUMAN',
    customerName: 'Yair',
    customerPhone: '593967491847',
    lastMessage: 'Quiero hablar con una persona',
  })
  assert.match(human, /Atención humana solicitada/)
  assert.match(human, /\+593967491847/)
  assert.match(human, /Quiero hablar con una persona/)
  const privacy = buildHumanHandoffNotification({
    tenantName: 'Titanus Gym',
    mode: 'PRIVACY_HOLD',
    customerName: 'Yair',
    customerPhone: '593967491847',
    lastMessage: 'Retiren mi foto',
    summary: 'No debe mostrarse en privacidad',
  })
  assert.match(privacy, /Solicitud de privacidad/)
  assert.equal(privacy.includes('Retiren mi foto'), false)
  assert.equal(privacy.includes('No debe mostrarse en privacidad'), false)

  const privacyDeletion = buildHumanHandoffNotification({
    tenantName: 'Titanus Gym',
    mode: 'PRIVACY_DELETION',
    customerName: 'Cristhopher',
    customerPhone: '593967491847',
    lastMessage: 'Sí, borra todo',
    summary: 'No debe mostrarse el resumen',
  })
  assert.match(privacyDeletion, /Baja de privacidad solicitada/)
  assert.match(privacyDeletion, /eliminar todos sus datos de privacidad: fotos, videos, imagen y demás usos/i)
  assert.match(privacyDeletion, /Se conservan su nombre, cédula, teléfono y datos de fidelización/i)
  assert.equal(privacyDeletion.includes('No debe mostrarse el resumen'), false)
  assert.equal(privacyDeletion.includes('*'), false)
  assert.match(PRIVACY_DELETE_REGISTERED_REPLY, /datos de socio y fidelización \(nombre, cédula y teléfono\)/i)

  const withSummary = buildHumanHandoffNotification({
    tenantName: 'Titanus Gym',
    mode: 'HUMAN',
    customerName: 'Cristhopher',
    customerPhone: '593963410409',
    summary: 'El cliente consultó horarios, la mensualidad en Centro y el semestre en pareja.',
  })
  assert.match(withSummary, /Resumen de la conversación/)
  assert.match(withSummary, /El cliente consultó horarios, la mensualidad en Centro y el semestre en pareja\./)
  assert.doesNotMatch(withSummary, /Contexto de la conversación \(mensajes del cliente\)/)
  assert.doesNotMatch(withSummary, /Última respuesta del bot/)

  const enrollmentNotice = buildHumanHandoffNotification({
    tenantName: 'Titanus Gym',
    mode: 'ENROLLMENT',
    customerName: 'Cristhopher',
    customerPhone: '593963410409',
    summary: 'Pre-inscripción registrada desde el bot.',
  })
  assert.match(enrollmentNotice, /Pre-inscripción registrada/)
  assert.match(enrollmentNotice, /Pre-inscripción registrada desde el bot\./)
})

test('resumen para recepción: IA breve y respaldo legible si falla', async () => {
  const input = {
    tenantName: 'Titanus Gym',
    messages: [
      '¿Qué horarios tiene el gimnasio?',
      '¿Hay MMA en el Sur?',
      '¿Cuánto cuesta y hay plan en pareja?',
      'Quiero utilizar la promoción, ¿cómo hago?',
    ],
    lastMessage: 'Quiero utilizar la promoción, ¿cómo hago?',
    lastAssistantReply: 'Tenemos una promoción vigente hasta el 25 de diciembre.',
    previousSummary: {
      tema: 'Promociones',
      sede: 'Sur',
      planConsultado: 'Plan de pareja',
      opcionesMostradas: ['Mensualidad Estándar', 'Plan de pareja'],
      eleccionExplicita: null,
      preguntaPendiente: 'Cómo usar la promoción',
    },
  }
  let seenBody: Record<string, unknown> = {}
  const fakeFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: 'El cliente pregunta por horarios y MMA en Sur, costos y plan en pareja. Quiere usar la promoción vigente y pregunta cómo hacerlo.',
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }) as typeof fetch
  const generated = await generateHandoffSummary(input, {
    fetchImpl: fakeFetch,
    env: { CHATBOT_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'test-key' },
  })
  assert.match(generated, /Quiere usar la promoción vigente/)
  assert.match(JSON.stringify(seenBody.messages), /No inventes precios, promociones ni condiciones/)
  assert.match(JSON.stringify(seenBody.messages), /Quiero utilizar la promoción/)

  const failing = await generateHandoffSummary(input, {
    fetchImpl: (async () => new Response('error', { status: 500 })) as typeof fetch,
    env: { CHATBOT_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'test-key' },
  })
  assert.match(failing, /Tema: Promociones/)
  assert.match(failing, /Sede: Sur/)
  assert.match(failing, /Pendiente: Cómo usar la promoción/)
  assert.match(failing, /Último mensaje del cliente: Quiero utilizar la promoción/)
  const fallback = buildHandoffSummaryFallback({ tenantName: 'Titanus Gym', messages: [] })
  assert.equal(fallback, 'El cliente solicita atención de recepción.')
})

test('simulador demo: usa planes oficiales y responde sin IA', () => {
  const catalog = buildOfficialCatalog(plans, branches, 'USD')

  const price = runDemoSimulator({ message: '¿Cuánto cuesta el plan mensual en Centro?', settings, catalog })
  assert.equal(price.intent, 'plan')
  assert.equal(price.planId, 'p-centro-mensual')
  assert.equal(price.officialPrice, '30.00')
  assert.equal(price.branchId, 'b-centro')
  assert.equal(price.dryRun, true)
  assert.equal(price.ai, false)
  assert.match(price.reply, /USD 30\.00/)
  assert.doesNotMatch(price.reply, /100/)

  const asksBranch = runDemoSimulator({ message: 'precio mensual', settings, catalog })
  assert.equal(asksBranch.intent, 'plans')
  assert.match(asksBranch.reply, /¿En qué sede/)

  const sur = runDemoSimulator({ message: 'planes', branchId: 'b-sur', settings, catalog })
  assert.equal(sur.intent, 'plans')
  assert.match(sur.reply, /USD 35\.00/)
  assert.doesNotMatch(sur.reply, /30\.00/)

  const multi = runDemoSimulator({ message: 'semestral en Sur', settings, catalog })
  assert.equal(multi.intent, 'plan')
  assert.equal(multi.planId, 'p-multi')
  assert.match(multi.reply, /USD 160\.00/)

  const explicitBranch = runDemoSimulator({ message: 'precio mensual en Sur', branchId: 'b-centro', settings, catalog })
  assert.equal(explicitBranch.intent, 'plan')
  assert.equal(explicitBranch.planId, 'p-sur-mensual')
  assert.match(explicitBranch.reply, /USD 35\.00/)

  const demoBranches = [
    { id: 'd-centro', name: 'Centro Demo', code: 'CENTRO', isMain: true, isActive: true },
    { id: 'd-sur', name: 'Sur Demo', code: 'SUR', isMain: false, isActive: true },
  ]
  const demoPlans = [
    { id: 'd-plan-centro', name: 'Mensual', price: '30', durationDays: 30, isActive: true, branchId: 'd-centro' },
    { id: 'd-plan-sur', name: 'Mensual', price: '35', durationDays: 30, isActive: true, branchId: 'd-sur' },
  ]
  const demoCatalogs = buildOfficialCatalog(demoPlans, demoBranches, 'USD')
  const namedBranch = runDemoSimulator({
    message: '¿Cuánto cuesta el plan mensual en Centro Demo?',
    settings: { branches: [], humanNotifyPhones: [] },
    catalog: demoCatalogs,
  })
  assert.equal(namedBranch.intent, 'plan')
  assert.equal(namedBranch.planId, 'd-plan-centro')
  assert.equal(namedBranch.officialPrice, '30.00')
})

test('simulador demo: horarios por sede y derivaciones sin IA', () => {
  const catalog = buildOfficialCatalog(plans, branches, 'USD')

  const hoursCentro = runDemoSimulator({ message: '¿Cuál es el horario?', branchId: 'b-centro', settings, catalog })
  assert.equal(hoursCentro.intent, 'hours')
  assert.match(hoursCentro.reply, /Horarios de Centro/)
  assert.match(hoursCentro.reply, /Lunes: 06:00-21:00/)

  const hoursSur = runDemoSimulator({ message: 'horario Sur', settings, catalog })
  assert.equal(hoursSur.intent, 'hours')
  assert.match(hoursSur.reply, /Horarios de Sur/)
  assert.match(hoursSur.reply, /Lunes: 07:00-20:00/)

  const hoursNoBranch = runDemoSimulator({ message: 'horario', settings, catalog })
  assert.equal(hoursNoBranch.intent, 'hours')
  assert.match(hoursNoBranch.reply, /¿En qué sede/)

  const emptyHours = runDemoSimulator({ message: 'horario', branchId: 'b-jag', settings, catalog })
  assert.match(emptyHours.reply, /No hay horarios cargados/)

  const privacy = runDemoSimulator({ message: 'Retiren mi foto de los anuncios', settings, catalog })
  assert.equal(privacy.intent, 'privacy')
  assert.equal(privacy.dryRun, true)
  assert.equal(privacy.ai, false)

  const human = runDemoSimulator({ message: 'Quiero hablar con una persona', settings, catalog })
  assert.equal(human.intent, 'human')

  const unknown = runDemoSimulator({ message: '¿Tienen sauna finlandesa?', branchId: 'b-centro', settings, catalog })
  assert.equal(unknown.intent, 'human')
})

test('estado SaaS por empresa: sin configurar, desactivado, activado y revisión de instancia', () => {
  const base: TenantChatbotSummary = {
    evolutionInstanceName: 'gym_empresa',
    enabled: true,
    textEnabled: true,
    audioEnabled: false,
    imageEnabled: false,
    activationVersion: 1,
    apiKeyLast4: null,
    activatedAt: null,
  }
  assert.equal(getChatbotTenantStatus('gym_empresa', null).key, 'unconfigured')
  assert.equal(getChatbotTenantStatus('gym_empresa', { ...base, enabled: false }).key, 'disabled')
  assert.equal(getChatbotTenantStatus('gym_empresa', base).key, 'enabled')
  assert.equal(getChatbotTenantStatus('otra_instancia', base).key, 'review')
  assert.equal(getChatbotTenantStatus(null, base).key, 'review')

  assert.equal(matchesChatbotFilter('gym_empresa', base, 'all'), true)
  assert.equal(matchesChatbotFilter('gym_empresa', base, 'with'), true)
  assert.equal(matchesChatbotFilter('gym_empresa', base, 'without'), false)
  assert.equal(matchesChatbotFilter('gym_empresa', base, 'enabled'), true)
  assert.equal(matchesChatbotFilter('gym_empresa', base, 'disabled'), false)
  assert.equal(matchesChatbotFilter('gym_empresa', null, 'without'), true)
  assert.equal(matchesChatbotFilter('gym_empresa', { ...base, enabled: false }, 'disabled'), true)
  assert.equal(matchesChatbotFilter('gym_empresa', { ...base, enabled: false }, 'enabled'), false)
})

test('clasificador de entrada: Club, bot, privacidad, humano y multimedia', () => {
  const emptyState: ClubStateSnapshot = {
    hasCustomer: false,
    pendingName: false,
    pendingCedula: false,
    pendingBranch: false,
    pendingCoach: false,
    pendingStars: false,
    pendingComment: false,
    pendingPlan: false,
    controlledByHuman: false,
    privacyHold: false,
  }
  const classify = (text: string, patch: Partial<ClubStateSnapshot> = {}, hasMedia = false) =>
    classifyIncomingMessage({ text, hasMedia, clubState: { ...emptyState, ...patch } })

  assert.equal(isStrictQrCommand('Hola, mi código es MEM-SUR-7A9B'), true)
  assert.equal(isStrictQrCommand('MEM'), true)
  assert.equal(isStrictQrCommand('Hola, quiero info del plan MEM'), false)
  assert.equal(looksLikePersonName('Ana García'), true)
  assert.equal(looksLikePersonName('precio mensual'), false)

  // Comandos y estados deterministas de Club.
  assert.equal(classify('Hola, mi código es MEM-SUR-7A9B'), 'club')
  assert.equal(classify('Ana García', { pendingName: true }), 'club')
  assert.equal(classify('1712345678', { pendingCedula: true }), 'club')
  assert.equal(classify('1234567890', { pendingCedula: true }), 'club')
  assert.equal(classify('Excelente atención', { pendingComment: true }), 'club')
  assert.equal(classify('2', { pendingBranch: true }), 'club')
  assert.equal(classify('5', { pendingStars: true }), 'club')
  assert.equal(classify('1', { pendingPlan: true }), 'club')

  // Consultas comerciales no se guardan como nombre/comentario ni crean socio.
  assert.equal(classify('¿Cuánto cuesta el plan mensual?', { pendingName: true }), 'bot')
  assert.equal(classify('¿Cuánto cuesta el plan mensual?', { pendingComment: true }), 'bot')
  assert.equal(classify('precio mensual', { pendingBranch: true }), 'bot')
  assert.equal(classify('¿Cuánto cuesta el plan mensual?'), 'bot')
  assert.equal(classify('Hola'), 'bot')

  // Ambigüedad en estado de Club: derivar sin sobrescribir nombre/comentario.
  assert.equal(classify('¿Me ayudas?', { pendingName: true }), 'human')
  assert.equal(classify('quizás luego', { pendingBranch: true }), 'human')

  // Saldo: Club solo para socio existente; nunca alta automática.
  assert.equal(classify('saldo', { hasCustomer: true }), 'club')
  assert.equal(classify('mensualidad', { hasCustomer: true }), 'club')
  assert.equal(classify('saldo', { hasCustomer: false }), 'human')
  assert.equal(classify('mensualidad', { hasCustomer: false }), 'human')

  // Todo el lenguaje natural (privacidad, humano, comercial) lo entiende la IA; no hay filtros por palabras.
  assert.equal(classify('Retiren mi foto de los anuncios'), 'bot')
  assert.equal(classify('Quiero hablar con una persona'), 'bot')
  assert.equal(classify('Hola', { controlledByHuman: true }), 'human')
  assert.equal(classify('Retiren mi foto de los anuncios', { controlledByHuman: true }), 'human')
  assert.equal(classify('Retiren mi foto de los anuncios', { privacyHold: true }), 'privacy')

  // Multimedia fuera del piloto de texto; audio habilitado va al bot si no hay estado Club pendiente.
  assert.equal(classify('', {}, true), 'media')
  assert.equal(classify('Retiren mi foto', {}, true), 'media')
  assert.equal(
    classifyIncomingMessage({
      text: '',
      hasMedia: true,
      isAudio: true,
      audioEnabled: true,
      clubState: emptyState,
    }),
    'audio'
  )
  assert.equal(
    classifyIncomingMessage({
      text: '',
      hasMedia: true,
      isAudio: true,
      audioEnabled: false,
      clubState: emptyState,
    }),
    'media'
  )
  assert.equal(
    classifyIncomingMessage({
      text: '',
      hasMedia: true,
      isAudio: true,
      audioEnabled: true,
      clubState: { ...emptyState, pendingName: true },
    }),
    'media'
  )

  // /reset es el único comando de reinicio; las frases naturales ya no borran la conversación.
  assert.equal(isResetCommand('/reset'), true)
  assert.equal(isResetCommand(' /RESET '), true)
  assert.equal(isResetCommand('reset'), false)
  assert.equal(isResetCommand('reiniciar'), false)
  assert.equal(isResetCommand('Quiero empezar de nuevo'), false)
  assert.equal(classify('/reset', { controlledByHuman: true }), 'bot')
  assert.equal(classify('reiniciar', { controlledByHuman: true }), 'human')
  // Sin determinismo para lenguaje natural: la IA interpreta baja, privacidad y humano con tools.
  assert.equal(classify('borren mis datos personales'), 'bot')
  assert.equal(classify('Quiero darme de baja'), 'bot')
  assert.equal(classify('quiero cancelar mi membresía'), 'bot')
  assert.equal(classify('Quiero darme de baja y retirar mis datos'), 'bot')
  assert.equal(classify('Quiero darme de baja de la protección de datos'), 'bot')
  assert.equal(classify('Quiero dejar de recibir mensajes'), 'bot')
  assert.equal(classify('No más promociones por favor'), 'bot')
})

test('atención humana: el bot retoma el control después de 1 hora', () => {
  const now = new Date('2026-12-22T20:00:00Z')
  const until = humanControlUntil(now)
  assert.equal(CHATBOT_POLICY.humanControlMs, 60 * 60 * 1000)
  assert.equal(until.getTime() - now.getTime(), 60 * 60 * 1000)

  const active = { controlMode: 'HUMAN', expiresAt: until, updatedAt: now }
  assert.equal(isHumanConversationExpired(active, new Date(now.getTime() + 59 * 60 * 1000)), false)
  assert.equal(isHumanConversationExpired(active, new Date(now.getTime() + 60 * 60 * 1000)), true)

  // Conversaciones antiguas en HUMAN (incluso con expiresAt largo heredado) vuelven al bot tras 1 h.
  const legacy = {
    controlMode: 'HUMAN',
    expiresAt: new Date(now.getTime() + 720 * 60 * 60 * 1000),
    updatedAt: new Date(now.getTime() - 61 * 60 * 1000),
  }
  assert.equal(isHumanConversationExpired(legacy, now), true)
  assert.equal(isHumanConversationExpired({ controlMode: 'HUMAN', expiresAt: null, updatedAt: now }, now), false)

  assert.equal(isHumanConversationExpired({ controlMode: 'BOT', expiresAt: new Date(0), updatedAt: new Date(0) }, now), false)
  assert.equal(isHumanConversationExpired({ controlMode: 'PRIVACY_HOLD', expiresAt: null, updatedAt: new Date(0) }, now), false)
})

test('promociones informativas: se ofrece conocerlas en vez de enviarlas de golpe', () => {
  // La promo base del fixture está vencida para toolContext.now (2026-12-17): no se ofrece.
  assert.equal(buildActivePromotionsOffer(toolContext), null)

  const activeSettings: ChatbotSettings = {
    branches: settings.branches.map((branch) =>
      branch.branchId === 'b-centro'
        ? {
            ...branch,
            promotions: [
              {
                title: 'Promo activa',
                description: 'Dos semanas de inscripción gratis',
                startDate: '2026-12-10',
                endDate: '2026-12-31',
                active: true,
              },
              {
                title: 'Promo apagada',
                description: 'No debe salir',
                startDate: '2026-12-10',
                endDate: '2026-12-31',
                active: false,
              },
            ],
          }
        : branch
    ),
    humanNotifyPhones: [],
  }
  const offer = buildActivePromotionsOffer({ ...toolContext, settings: activeSettings })
  assert.equal(offer, PROMOTION_OFFER_TEXT)
  assert.match(offer ?? '', /promociones/i)
  assert.doesNotMatch(offer ?? '', /Promo activa|Centro:|vigente hasta/)
  assert.equal(offer?.includes('Promo apagada'), false)

  // Promoción replicada en todas las sedes: es del gimnasio y la oferta no se duplica.
  const repeatedSettings: ChatbotSettings = {
    branches: settings.branches.map((branch) => ({
      ...branch,
      promotions: [
        {
          title: 'Promo única',
          description: 'Válida en todo el gimnasio',
          startDate: '2026-12-10',
          endDate: '2026-12-31',
          active: true,
        },
      ],
    })),
    humanNotifyPhones: [],
  }
  assert.equal(buildActivePromotionsOffer({ ...toolContext, settings: repeatedSettings }), PROMOTION_OFFER_TEXT)

  const withOffer = appendPromotionOfferToReply('Hola, ¿en qué te ayudo?', offer)
  assert.equal(withOffer, `Hola, ¿en qué te ayudo?\n\n${offer}`)
  // Si la respuesta ya incluye la oferta, no se duplica.
  assert.equal(appendPromotionOfferToReply(withOffer, offer), withOffer)
  assert.equal(appendPromotionOfferToReply('Hola', null), 'Hola')
})

test('presentación inicial: la primera respuesta dice que es el asistente de Titanus Gym', () => {
  assert.equal(
    ensureInitialIntroduction('¡Hola! ¿En qué te puedo ayudar? 😊', 'Titanus Gym'),
    '¡Hola! Soy el asistente de Titanus Gym. ¿En qué te puedo ayudar? 😊'
  )
  assert.equal(
    ensureInitialIntroduction('Claro, te ayudo con eso.', 'Titanus Gym'),
    '¡Hola! Soy el asistente de Titanus Gym. Claro, te ayudo con eso.'
  )
  // Si la IA ya se presentó con el nombre del gimnasio, no se duplica.
  assert.equal(
    ensureInitialIntroduction('¡Hola! Soy el asistente de Titanus Gym. ¿En qué te ayudo?', 'Titanus Gym'),
    '¡Hola! Soy el asistente de Titanus Gym. ¿En qué te ayudo?'
  )
})

test('multimedia: aviso fijo de imagen/video o audio sin derivar a humano', () => {
  assert.equal(buildMediaNoticeReply(false, false), MEDIA_NOTICE_REPLY)
  assert.match(MEDIA_NOTICE_REPLY, /no puedo ver imágenes, videos ni archivos/i)
  assert.equal(buildMediaNoticeReply(false, true), MEDIA_NOTICE_REPLY)
  assert.equal(buildMediaNoticeReply(true, false), AUDIO_DISABLED_REPLY)
  assert.match(AUDIO_DISABLED_REPLY, /no puedo escuchar notas de voz/i)
  assert.equal(buildMediaNoticeReply(true, true), AUDIO_PENDING_CLUB_REPLY)
  assert.match(AUDIO_PENDING_CLUB_REPLY, /mientras completas el proceso en curso/i)
})

test('guardrails del servidor: bloquea precios y enlaces inventados por la IA', () => {
  const context = makeAiContext({ message: '¿Cuánto cuesta el plan mensual?' })

  assert.deepEqual(
    validateBotReply({ reply: 'En Centro el plan Mensual cuesta $30.00 USD.', handoff: false }, context),
    { reply: 'En Centro el plan Mensual cuesta $30.00 USD.', handoff: false }
  )
  assert.deepEqual(
    validateBotReply({ reply: 'El plan cuesta 75.50 USD.', handoff: false }, context),
    { reply: 'El plan cuesta 75.50 USD.', handoff: false }
  )

  const inventedPrice = validateBotReply({ reply: 'El plan cuesta $20.00 USD.', handoff: false }, context)
  assert.equal(inventedPrice.handoff, true)
  assert.equal(inventedPrice.controlMode, 'HUMAN')
  assert.match(inventedPrice.reply, /Para no darte un dato equivocado/)
  assert.match(inventedPrice.reply, /recepción/)

  // El detalle del bloqueo queda disponible para el registro de errores del bot.
  const priceDetail = validateBotReplyDetailed(
    { reply: 'El plan de pareja cuesta $55 y sale $27.50 por persona.', handoff: false },
    context
  )
  assert.equal(priceDetail.issue?.code, 'invented_price')
  assert.deepEqual(priceDetail.issue?.details?.unknownAmounts, [55, 27.5])
  assert.equal(priceDetail.result.handoff, true)
  assert.match(priceDetail.issue?.summary ?? '', /27\.5/)
  const correction = buildGuardrailCorrection(priceDetail.issue!)
  assert.match(correction, /27\.5/)
  assert.match(correction, /no dividas ni calcules precios por persona/i)

  const inventedLink = validateBotReply({ reply: 'Paga aquí: https://pago-falso.example', handoff: false }, context)
  assert.equal(inventedLink.handoff, true)
  assert.doesNotMatch(inventedLink.reply, /pago-falso/)
  const linkDetail = validateBotReplyDetailed(
    { reply: 'Paga aquí: https://pago-falso.example', handoff: false },
    context
  )
  assert.equal(linkDetail.issue?.code, 'disallowed_url')
  assert.deepEqual(linkDetail.issue?.details?.disallowedUrls, ['https://pago-falso.example'])

  const tooLong = validateBotReply({ reply: 'x'.repeat(4001), handoff: false }, context)
  assert.equal(tooLong.handoff, true)

  // Respuestas factuales del servidor (p. ej. saldo) no se bloquean como precio de plan.
  const serverBalance = validateBotReply(
    { reply: 'Tu saldo disponible es $42.50 USD.', handoff: false, serverAuthored: true },
    context
  )
  assert.equal(serverBalance.reply, 'Tu saldo disponible es $42.50 USD.')
  assert.equal(serverBalance.serverAuthored, true)
  assert.equal(serverBalance.handoff, false)

  const directControl = validateBotReply(
    { reply: 'Te derivo con recepción.', handoff: true, controlMode: 'HUMAN', serverAuthored: true },
    context
  )
  assert.equal(directControl.controlMode, 'HUMAN')
  assert.equal(directControl.handoff, true)

  // Formato WhatsApp: texto plano profesional, sin asteriscos ni marcas Markdown.
  assert.equal(
    normalizeWhatsAppFormatting('*Duración 30 días*\n- Plan UNL — $25'),
    'Duración 30 días\n- Plan UNL — $25'
  )
  assert.equal(
    normalizeWhatsAppFormatting('**Duración 30 días**\n### Planes\n_Plan UNL_ — $25\n`nota`'),
    'Duración 30 días\nPlanes\nPlan UNL — $25\nnota'
  )
  const formatted = validateBotReply(
    { reply: '**Duración 30 días**\n- Plan Mensual — $30.00', handoff: false },
    context
  )
  assert.equal(formatted.reply, 'Duración 30 días\n- Plan Mensual — $30.00')
  assert.equal(formatted.reply.includes('*'), false)
  assert.equal(buildHumanHandoffNotification({
    tenantName: 'Titanus Gym',
    mode: 'HUMAN',
    customerPhone: '593967491847',
    lastMessage: 'Hola',
  }).includes('*'), false)
})

test('respuestas largas: se dividen en mensajes cortos y naturales', () => {
  const plansReply = `Estos son los planes de la sede UTPL:
• Mensualidad Estándar: 25 USD (30 días)
• Plan Estudiante 3 sedes: 35 USD (30 días)
• Plan 3 sedes gimnasios: 40 USD (30 días)
• Plan de pareja: 48 USD (30 días)
• Plan Trimestral: 70 USD (90 días)
• Semestral: 130 USD (180 días)
• Anual: 240 USD (360 días)

Para dos personas, el Plan de pareja es el que aplica: 48 USD por 30 días.

Sobre descuentos para grupos de amigos: no tengo promociones activas publicadas, así que esa condición la confirma recepción. Puedes comunicarte por este mismo WhatsApp, o si prefieres te paso con una persona del equipo por aquí.`
  const plansParts = splitBotReplyIntoMessages(plansReply)
  assert.equal(plansParts.length, 3)
  assert.match(plansParts[0], /^Estos son los planes de la sede UTPL/)
  assert.match(plansParts[1], /^Para dos personas/)
  assert.match(plansParts[2], /^Sobre descuentos/)

  const comparisonReply = `No exactamente. La mayoría de planes coinciden entre Centro y Sur, pero UTPL tiene precios distintos en varios.

CENTRO Y SUR (iguales)
• Plan UNL: 25 USD (30 días)
• Plan UTPL: 27 USD (30 días)
• Mensualidad Estándar: 30 USD (30 días)
• Plan Estudiante 3 sedes: 35 USD (30 días)
• Plan 3 sedes gimnasios: 40 USD (30 días)
• Plan de pareja: 55 USD (30 días)
• Plan Trimestral: 75 USD (90 días)
• Semestral: 140 USD (180 días)
• Anual: 250 USD (360 días)

UTPL
• Mensualidad Estándar: 25 USD (30 días)
• Plan Estudiante 3 sedes: 35 USD (30 días)
• Plan 3 sedes gimnasios: 40 USD (30 días)
• Plan de pareja: 48 USD (30 días)
• Plan Trimestral: 70 USD (90 días)
• Semestral: 130 USD (180 días)
• Anual: 240 USD (360 días)

En UTPL no aparecen los planes UNL ni UTPL. ¿Te paso el detalle de algún plan en particular?`
  const comparisonParts = splitBotReplyIntoMessages(comparisonReply)
  assert.equal(comparisonParts.length, 4)
  assert.match(comparisonParts[0], /^No exactamente/)
  assert.match(comparisonParts[1], /^CENTRO Y SUR/)
  assert.match(comparisonParts[2], /^UTPL/)
  assert.match(comparisonParts[3], /^En UTPL no aparecen/)
  assert.ok(comparisonParts.every((part) => part.length <= 500))

  assert.deepEqual(splitBotReplyIntoMessages('Hola, ¿en qué te ayudo?'), ['Hola, ¿en qué te ayudo?'])
  assert.deepEqual(splitBotReplyIntoMessages('   '), [])
})

test('clave de conversación: HMAC estable por empresa, instancia y número', () => {
  const previous = process.env.CHATBOT_CONVERSATION_SECRET
  process.env.CHATBOT_CONVERSATION_SECRET = 's'.repeat(64)
  try {
    const a = buildConversationKey('t1', 'inst1', '593900000001')
    const b = buildConversationKey('t1', 'inst1', '593900000001')
    const otherTenant = buildConversationKey('t2', 'inst1', '593900000001')
    const otherInstance = buildConversationKey('t1', 'inst2', '593900000001')
    assert.match(a, /^[a-f0-9]{64}$/)
    assert.equal(a, b)
    assert.notEqual(a, otherTenant)
    assert.notEqual(a, otherInstance)
    assert.equal(JSON.stringify(a).includes('593900000001'), false)
  } finally {
    if (previous === undefined) delete process.env.CHATBOT_CONVERSATION_SECRET
    else process.env.CHATBOT_CONVERSATION_SECRET = previous
  }
})

test('herramientas registradas: catálogo de tools sin datos de tenant en argumentos', () => {
  assert.deepEqual(BOT_TOOL_NAMES, [
    'consultar_planes',
    'consultar_horarios',
    'consultar_sedes',
    'calcular_distancia_sedes',
    'consultar_informacion_general',
    'consultar_promociones',
    'consultar_membresia',
    'consultar_saldo',
    'consultar_cashback',
    'derivar_privacidad',
    'derivar_humano',
    'solicitar_baja_privacidad',
    'editar_privacidad',
    'iniciar_inscripcion',
  ])
  assert.equal(BOT_TOOL_DEFINITIONS.length, 14)
  assert.deepEqual(ADMIN_TOOL_NAMES, [
    'admin_actualizar_horario_semanal',
    'admin_registrar_excepcion_horario',
    'admin_gestionar_promocion',
  ])
  assert.equal(ADMIN_TOOL_DEFINITIONS.length, 3)
  assert.equal(BOT_TOOL_NAMES.some((name) => ADMIN_TOOL_NAMES.includes(name)), false)
  assert.equal(BOT_TOOL_NAMES.includes('reiniciar_conversacion'), false)
  for (const definition of BOT_TOOL_DEFINITIONS) {
    assert.equal(definition.type, 'function')
    const properties = (definition.function.parameters as { properties?: Record<string, unknown> }).properties ?? {}
    assert.equal('tenantId' in properties, false)
    assert.equal('cliente' in properties, false)
    assert.equal('telefono' in properties, false)
  }
  // Los parámetros opcionales aceptan null para que el proveedor no rechace tool calls con null.
  const horariosProps = (BOT_TOOL_DEFINITIONS.find((d) => d.function.name === 'consultar_horarios')!.function.parameters as {
    properties: Record<string, { type: unknown }>
  }).properties
  assert.deepEqual(horariosProps.sede.type, ['string', 'null'])
  assert.deepEqual(horariosProps.fecha.type, ['string', 'null'])
})

test('consultar_planes: precios oficiales por sede y aislamiento multiempresa', () => {
  const centro = executeBotTool('consultar_planes', { sede: 'Centro' }, toolContext)
  assert.equal(centro.ok, true)
  const centroData = centro.modelResult as { sede: string; planes: Array<{ nombre: string; precio: string }> }
  assert.equal(centroData.sede, 'Centro')
  assert.deepEqual(centroData.planes.map((plan) => plan.precio), ['30.00', '75.50', '160.00', '300.00'])
  assert.equal(centroData.planes[0].nombre, 'Mensualidad Estándar')
  assert.match(centro.publicSummary ?? '', /^• Mensualidad Estándar — USD 30\.00/)
  assert.match(centro.publicSummary ?? '', /USD 30\.00/)
  assert.doesNotMatch(centro.publicSummary ?? '', /USD 35\.00/)

  const sur = executeBotTool('consultar_planes', { sede: 'Sur' }, toolContext)
  const surData = sur.modelResult as {
    planes: Array<{ precio: string }>
    planesPareja: Array<{ nombre: string; precio: string }>
    guia: string
  }
  assert.ok(surData.planes.some((plan) => plan.precio === '35.00'))
  assert.ok(!surData.planes.some((plan) => plan.precio === '30.00'))
  assert.match(surData.guia, /no dividas ni calcules el precio por persona/i)

  const contextWithCouplePlan: BotToolContext = {
    ...toolContext,
    catalog: buildOfficialCatalog(
      [
        { id: 'p-sur-mensual', name: 'Mensualidad Estándar', price: '30', durationDays: 30, isActive: true, branchId: 'b-sur' },
        { id: 'p-sur-pareja', name: 'Plan de pareja', price: '55', durationDays: 30, isActive: true, branchId: 'b-sur' },
      ],
      branches,
      'USD'
    ),
  }
  const couple = executeBotTool('consultar_planes', { sede: 'Sur' }, contextWithCouplePlan)
  const coupleData = couple.modelResult as { planesPareja: Array<{ nombre: string; precio: string }>; guia: string }
  assert.deepEqual(coupleData.planesPareja, [
    { nombre: 'Plan de pareja', precio: '55.00', moneda: 'USD' },
  ])
  const coupleModel = couple.modelResult as { planes: unknown[]; planesPareja: unknown[]; planBase: unknown }
  assert.doesNotMatch(JSON.stringify([coupleModel.planes, coupleModel.planesPareja, coupleModel.planBase]), /duracionDias|30 días|por 30/)
  assert.doesNotMatch(couple.publicSummary ?? '', /30 días|por 30/)
  assert.match(coupleData.guia, /no agregues la duración en días/)

  const unknown = executeBotTool('consultar_planes', { sede: 'Sede Fantasma' }, toolContext)
  assert.equal(unknown.ok, false)
  assert.match(unknown.publicSummary ?? '', /No encontré la sede/)

  const otherCatalog = buildOfficialCatalog(
    [{ id: 'p-otra', name: 'Mensual Otra', price: '99', durationDays: 30, isActive: true, branchId: 'b-otra' }],
    [{ id: 'b-otra', name: 'Otra Sede', code: 'OTRA', isMain: true, isActive: true }],
    'USD'
  )
  const otherContext: BotToolContext = {
    tenantId: 'tenant-otro',
    now: toolContext.now,
    catalog: otherCatalog,
    settings: { branches: [], humanNotifyPhones: [] },
    customer: null,
  }
  // Aunque el modelo intente inyectar otro tenantId, el ejecutor usa solo su contexto.
  const leaked = executeBotTool('consultar_planes', { sede: 'Otra Sede', tenantId: 'tenant-demo' }, toolContext)
  assert.equal(leaked.ok, false)
  const own = executeBotTool('consultar_planes', { sede: 'Otra Sede' }, otherContext)
  assert.equal(own.ok, true)
  assert.match(own.publicSummary ?? '', /USD 99\.00/)
  assert.doesNotMatch(own.publicSummary ?? '', /30\.00/)
})

test('consultar_horarios: excepción por fecha antes del horario semanal', () => {
  const closed = executeBotTool('consultar_horarios', { sede: 'Centro', fecha: '2026-12-25' }, toolContext)
  assert.equal(closed.ok, true)
  const closedData = closed.modelResult as { cerrado: boolean; horario: string | null; nota: string }
  assert.equal(closedData.cerrado, true)
  assert.equal(closedData.horario, null)
  assert.match(closed.publicSummary ?? '', /cerrado el 2026-12-25/)
  assert.match(closed.publicSummary ?? '', /Navidad/)

  const regular = executeBotTool('consultar_horarios', { sede: 'Centro', fecha: '2026-12-24' }, toolContext)
  assert.match(regular.publicSummary ?? '', /06:00-21:00/)
  const sunday = executeBotTool('consultar_horarios', { sede: 'Centro', fecha: '2026-12-20' }, toolContext)
  assert.match(sunday.publicSummary ?? '', /cerrado/)

  const weekly = executeBotTool('consultar_horarios', { sede: 'Sur' }, toolContext)
  assert.match(weekly.publicSummary ?? '', /Lunes: 07:00-20:00/)
  const noBranch = executeBotTool('consultar_horarios', {}, toolContext)
  assert.equal(noBranch.ok, false)
  assert.match(noBranch.publicSummary ?? '', /Indica la sede/)
  const noHours = executeBotTool('consultar_horarios', { sede: 'Jaguares' }, toolContext)
  assert.match(noHours.publicSummary ?? '', /No hay horarios cargados/)
  assert.match(
    String((noHours.modelResult as { mensaje?: string }).mensaje ?? ''),
    /No hay horarios cargados/
  )
  const badDate = executeBotTool('consultar_horarios', { sede: 'Centro', fecha: '2026-02-31' }, toolContext)
  assert.equal(badDate.ok, false)
})

test('consultar_horarios: horarios de disciplinas por sede', () => {
  const withClasses: BotToolContext = {
    ...toolContext,
    settings: {
      ...settings,
      branches: settings.branches.map((branch) =>
        branch.branchId === 'b-centro'
          ? {
              ...branch,
              classes: [
                {
                  name: 'MMA',
                  days: [0, 1, 2, 3, 4],
                  hours: '16:00-17:00, 17:00-18:00',
                  note: '',
                },
                {
                  name: 'Bailoterapia',
                  days: [0, 2, 4],
                  hours: '07:00-08:00',
                  note: '',
                },
              ],
            }
          : branch
      ),
    },
  }
  const mma = executeBotTool('consultar_horarios', { sede: 'Centro', disciplina: 'MMA' }, withClasses)
  assert.equal(mma.ok, true)
  assert.match(mma.publicSummary ?? '', /Horarios de MMA en Centro/)
  assert.match(mma.publicSummary ?? '', /Lunes a viernes: 16:00 a 17:00, 17:00 a 18:00/)
  assert.doesNotMatch(mma.publicSummary ?? '', /11:00/)
  const dance = executeBotTool('consultar_horarios', { sede: 'Centro', disciplina: 'bailoterapia' }, withClasses)
  assert.match(dance.publicSummary ?? '', /Lunes, miércoles y viernes: 07:00 a 08:00/)
  const missing = executeBotTool('consultar_horarios', { sede: 'Centro', disciplina: 'Natación' }, withClasses)
  assert.match(missing.publicSummary ?? '', /No hay horarios de Natación cargados para Centro/)
  const weekly = executeBotTool('consultar_horarios', { sede: 'Centro' }, withClasses)
  assert.match(weekly.publicSummary ?? '', /Disciplinas con horario disponible: MMA, Bailoterapia/)
  assert.deepEqual((weekly.modelResult as { disciplinasDisponibles: string[] }).disciplinasDisponibles, [
    'MMA',
    'Bailoterapia',
  ])
})

test('consultar_sedes: dirección oficial por sede, sin teléfono, precios ni horarios', () => {
  const centro = executeBotTool('consultar_sedes', { sede: 'Centro' }, toolContext)
  assert.equal(centro.ok, true)
  const centroData = centro.modelResult as {
    sedes: Array<{ nombre: string; direccion: string | null; esPrincipal: boolean; enlaceMapa: string }>
    nota: string
  }
  assert.equal(centroData.sedes.length, 1)
  assert.equal(centroData.sedes[0].direccion, 'Av. Orillas del Zamora y Segundo Puertas Moreno, Loja')
  assert.equal('telefono' in centroData.sedes[0], false)
  assert.match(centroData.sedes[0].enlaceMapa, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/)
  assert.match(centro.publicSummary ?? '', /Dirección:/)
  assert.match(centro.publicSummary ?? '', /Mapa: https:\/\/www\.google\.com\/maps\/search\//)
  assert.equal((centro.publicSummary ?? '').match(/https:\/\//g)?.length, 1)
  assert.doesNotMatch(centro.publicSummary ?? '', /Teléfono:|593/)
  assert.doesNotMatch(centro.publicSummary ?? '', /\$30/)
  const mapReply = validateBotReply(
    { reply: `Esta es la dirección de Centro: ${centroData.sedes[0].enlaceMapa}`, handoff: false },
    makeAiContext()
  )
  assert.equal(mapReply.handoff, false)
  assert.match(mapReply.reply, /google\.com\/maps\/search/)

  const suro = executeBotTool('consultar_sedes', { sede: 'Sur' }, toolContext)
  assert.match(suro.publicSummary ?? '', /Av\. Pío Jaramillo/)
  assert.doesNotMatch(suro.publicSummary ?? '', /Teléfono:|593/)

  const jag = executeBotTool('consultar_sedes', { sede: 'Jaguares' }, toolContext)
  assert.match(jag.publicSummary ?? '', /Sin dirección publicada/)

  // Sin sede: primero pregunta en qué sede quiere consultar (el worker adjunta los botones de sede),
  // sin enviar direcciones ni mapas de todas las sedes.
  const all = executeBotTool('consultar_sedes', {}, toolContext)
  assert.equal(all.ok, true)
  assert.match(all.directReply ?? '', /¿En qué sede quieres consultar\?/)
  assert.match(all.directReply ?? '', /Centro, Sur, Jaguares/)
  assert.equal((all.directReply ?? '').includes('https://'), false)
  assert.doesNotMatch(all.publicSummary ?? '', /https:\/\//)
  const allModel = all.modelResult as { requiereSede?: boolean; sedes?: string[] }
  assert.equal(allModel.requiereSede, true)
  assert.deepEqual(allModel.sedes, ['Centro', 'Sur', 'Jaguares'])
  assert.equal(replyAsksForBranch(all.directReply ?? ''), true)
})

test('admin lenguaje natural: cambia horario semanal, excepciones y promociones con validación', async () => {
  const weekly = applyAdminWeeklySchedule({
    settings,
    catalog: baseCatalog,
    sede: 'Sur',
    dias: ['viernes'],
    abierto: true,
    horario: '08:00-13:00',
  })
  assert.equal(weekly.ok, true)
  if (weekly.ok) {
    const sur = weekly.settings.branches.find((branch) => branch.branchId === 'b-sur')!
    const centro = weekly.settings.branches.find((branch) => branch.branchId === 'b-centro')!
    assert.equal(sur.hours[4], '08:00-13:00')
    assert.equal(centro.hours[4], '06:00-21:00')
    assert.match(weekly.summary, /Horario semanal actualizado/)
    assert.match(weekly.summary, /Sur: viernes de 08:00 a 13:00/)
  }

  const closeSunday = applyAdminWeeklySchedule({
    settings,
    catalog: baseCatalog,
    sede: 'todas',
    dias: ['domingo'],
    abierto: false,
  })
  assert.equal(closeSunday.ok, true)
  if (closeSunday.ok) {
    for (const branch of closeSunday.settings.branches) {
      assert.equal(branch.hours[6], '')
    }
  }

  const badHours = applyAdminWeeklySchedule({
    settings,
    catalog: baseCatalog,
    sede: 'Sur',
    dias: ['viernes'],
    abierto: true,
    horario: '13:00-08:00',
  })
  assert.equal(badHours.ok, false)

  const utplAlias = applyAdminWeeklySchedule({
    settings,
    catalog: baseCatalog,
    sede: 'la técnica',
    dias: ['sábado'],
    abierto: true,
    horario: '09:00-14:00',
  })
  assert.equal(utplAlias.ok, true)
  if (utplAlias.ok) {
    const utpl = utplAlias.settings.branches.find((branch) => branch.branchId === 'b-jag')!
    assert.equal(utpl.hours[5], '09:00-14:00')
  }

  const closedDate = applyAdminScheduleException({
    settings,
    catalog: baseCatalog,
    sede: 'Centro',
    fechas: ['2026-12-29'],
    cerrado: true,
    nota: 'Mantenimiento',
  })
  assert.equal(closedDate.ok, true)
  if (closedDate.ok) {
    const centro = closedDate.settings.branches.find((branch) => branch.branchId === 'b-centro')!
    const exception = centro.exceptions.find((item) => item.date === '2026-12-29')
    assert.deepEqual(exception, {
      date: '2026-12-29',
      closed: true,
      hours: '',
      note: 'Mantenimiento',
    })
    assert.match(closedDate.summary, /Cierre registrado/)
  }

  const specialDate = applyAdminScheduleException({
    settings: closedDate.ok ? closedDate.settings : settings,
    catalog: baseCatalog,
    sede: 'Sur',
    fechas: ['2026-12-31'],
    cerrado: false,
    horario: '08:00-13:00',
  })
  assert.equal(specialDate.ok, true)
  if (specialDate.ok) {
    const sur = specialDate.settings.branches.find((branch) => branch.branchId === 'b-sur')!
    assert.equal(sur.exceptions.find((item) => item.date === '2026-12-31')?.hours, '08:00-13:00')
  }

  const badDate = applyAdminScheduleException({
    settings,
    catalog: baseCatalog,
    sede: 'Centro',
    fechas: ['2026-02-31'],
    cerrado: true,
  })
  assert.equal(badDate.ok, false)

  const promo = applyAdminPromotion({
    settings,
    catalog: baseCatalog,
    accion: 'crear',
    sede: 'Sur',
    titulo: 'Promo enero',
    descripcion: 'Matrícula sin costo',
    fechaInicio: '2027-01-01',
    fechaFin: '2027-01-15',
    activa: true,
  })
  assert.equal(promo.ok, true)
  if (promo.ok) {
    const sur = promo.settings.branches.find((branch) => branch.branchId === 'b-sur')!
    assert.equal(sur.promotions[0]?.title, 'Promo enero')
    assert.equal(sur.promotions[0]?.active, true)
    assert.match(promo.summary, /Promoción creada/)
  }

  const deactivate = applyAdminPromotion({
    settings: promo.ok ? promo.settings : settings,
    catalog: baseCatalog,
    accion: 'desactivar',
    sede: 'Sur',
    titulo: 'Promo enero',
  })
  assert.equal(deactivate.ok, true)
  if (deactivate.ok) {
    const sur = deactivate.settings.branches.find((branch) => branch.branchId === 'b-sur')!
    assert.equal(sur.promotions[0]?.active, false)
    assert.match(deactivate.summary, /desactivada/)
  }

  const missingPromo = applyAdminPromotion({
    settings,
    catalog: baseCatalog,
    accion: 'desactivar',
    sede: 'Sur',
    titulo: 'No existe',
  })
  assert.equal(missingPromo.ok, false)

  const adminPrompt = buildSystemPrompt(
    makeAiContext({ toolContext: { ...toolContext, isAdminPhone: true } })
  )
  assert.match(adminPrompt, /Modo administrador/)
  assert.match(adminPrompt, /2026-12-17/)
  assert.doesNotMatch(buildSystemPrompt(makeAiContext()), /Modo administrador/)

  const unauthorized = await executeBotToolAsync(
    'admin_actualizar_horario_semanal',
    { sede: 'Sur', dias: ['viernes'], abierto: true, horario: '08:00-13:00' },
    toolContext
  )
  assert.equal(unauthorized.ok, false)
  assert.match(unauthorized.publicSummary ?? '', /No tienes permiso/)
})

test('apodos de universidades: la técnica/Marista -> UTPL y la Nacional/la Nasa -> Sur', () => {
  const prompt = buildSystemPrompt(makeAiContext())
  for (const alias of ['la técnica', 'la Marista', 'Universidad Técnica Particular de Loja', 'la Nacional', 'la Nasa', 'Universidad Nacional de Loja']) {
    assert.ok(prompt.includes(alias))
  }

  const utplPlans = executeBotTool('consultar_planes', { sede: 'la técnica' }, toolContext)
  assert.equal(utplPlans.ok, true)
  assert.equal((utplPlans.modelResult as { sede: string }).sede, 'Jaguares')
  const utplByName = executeBotTool('consultar_sedes', { sede: 'Universidad Técnica Particular de Loja' }, toolContext)
  assert.equal(utplByName.ok, true)
  assert.match(utplByName.publicSummary ?? '', /Jaguares/)

  const surPlans = executeBotTool('consultar_planes', { sede: 'la Nacional' }, toolContext)
  assert.equal(surPlans.ok, true)
  assert.equal((surPlans.modelResult as { sede: string }).sede, 'Sur')
  const surByNasa = executeBotTool('consultar_horarios', { sede: 'la Nasa' }, toolContext)
  assert.equal(surByNasa.ok, true)
  assert.equal((surByNasa.modelResult as { sede: string }).sede, 'Sur')
  const surByUniversity = executeBotTool('consultar_sedes', { sede: 'Universidad Nacional de Loja' }, toolContext)
  assert.match(surByUniversity.publicSummary ?? '', /Sur/)

  const startByAlias = executeBotTool('iniciar_inscripcion', { sede: 'la técnica' }, toolContext)
  assert.equal(startByAlias.ok, true)
  assert.equal(startByAlias.enrollmentStart?.branchName, 'Jaguares')
})

test('sedes y planes UTPL/Jaguares: alias Jaguares/técnica/Marista y sin mezclar Plan UTPL de Centro/Sur', () => {
  const prompt = buildSystemPrompt(makeAiContext())
  assert.match(prompt, /Jaguares/)
  assert.match(prompt, /matricularse/)
  assert.match(prompt, /Plan UTPL y el Plan UNL son planes de estudiante/)
  const startTool = BOT_TOOL_DEFINITIONS.find((tool) => tool.function.name === 'iniciar_inscripcion')
  assert.match(startTool?.function.description ?? '', /matricularse/)

  // En la base real la sede se llama "UTPL" (no "Jaguares"): el apodo debe resolverla igual.
  const utplNamedBranches = branches.map((branch) =>
    branch.id === 'b-jag' ? { ...branch, name: 'UTPL', code: 'UTPL' } : branch
  )
  const utplNamedCatalog = buildOfficialCatalog(
    [
      ...plans.filter((plan) => plan.id !== 'p-otra-sede'),
      { id: 'p-utpl-est', name: 'Plan Estudiante 3 sedes', price: '35', durationDays: 30, isActive: true, branchId: null, cashbackAmount: '0' },
      { id: 'p-utpl-base', name: 'Mensualidad Estándar', price: '25', durationDays: 30, isActive: true, branchId: 'b-jag', cashbackAmount: '0' },
    ],
    utplNamedBranches,
    'USD'
  )
  const utplContext: BotToolContext = { ...toolContext, catalog: utplNamedCatalog }
  for (const alias of ['Jaguares', 'UTPL', 'la técnica', 'la Marista', 'Jaguares UTPL']) {
    const res = executeBotTool('consultar_planes', { sede: alias }, utplContext)
    assert.equal(res.ok, true, `sede ${alias}`)
    const model = res.modelResult as { sede: string; guia: string }
    assert.equal(model.sede, 'UTPL')
    assert.match(model.guia, /no existe aquí el Plan UNL ni el Plan UTPL/)
  }
  const startJaguares = executeBotTool('iniciar_inscripcion', { sede: 'Jaguares' }, utplContext)
  assert.equal(startJaguares.enrollmentStart?.branchName, 'UTPL')
  assert.equal(resolveEnrollmentBranch(utplNamedCatalog, 'Jaguares')?.name, 'UTPL')

  const centro = executeBotTool('consultar_planes', { sede: 'Centro' }, utplContext)
  assert.equal(centro.ok, true)
  assert.match((centro.modelResult as { guia: string }).guia, /El Plan UTPL es un plan de estudiante de esta sede, no la sede UTPL\/Jaguares/)

  assert.equal(isEnrollmentStartPhrase('quiero matricularme'), true)
  assert.equal(isEnrollmentStartPhrase('me quiero matricular'), true)
  assert.equal(isEnrollmentStartPhrase('quiero inscribirme'), true)
  assert.equal(isEnrollmentStartPhrase('hola'), false)
})

test('calcular_distancia_sedes: geocodifica la dirección del cliente y ordena sedes por distancia', async () => {
  const geoBranches = [
    { ...branches[0], id: 'b-centro', name: 'Centro', code: 'CENTRO', latitude: -3.9937509, longitude: -79.1998474 },
    { ...branches[1], id: 'b-sur', name: 'Sur', code: 'SUR', latitude: -4.0326703, longitude: -79.2025944 },
    { ...branches[2], id: 'b-jag', name: 'UTPL', code: 'UTPL', latitude: -3.9848987, longitude: -79.1980288 },
  ]
  const geoContext: BotToolContext = {
    ...toolContext,
    catalog: buildOfficialCatalog(plans, geoBranches, 'USD'),
  }
  const requests: string[] = []
  const fakeFetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    requests.push(url)
    if (url.startsWith('https://nominatim.test/search')) {
      const q = new URL(url).searchParams.get('q') || ''
      if (q.includes('Cuxibamba y Ancón')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (q.includes('Cuxibamba')) {
        return new Response(JSON.stringify([{ lat: '-3.9997', lon: '-79.2019', display_name: 'Cuxibamba, Loja' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (q.includes('Ancón')) {
        return new Response(JSON.stringify([{ lat: '-3.9879', lon: '-79.2063', display_name: 'Ancón, Loja' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.startsWith('https://osrm.test/table/v1/driving/')) {
      return new Response(
        JSON.stringify({
          code: 'Ok',
          distances: [[900, 4500, 2000]],
          durations: [[120, 480, 300]],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    throw new Error(`URL inesperada: ${url}`)
  }) as typeof fetch

  const options = {
    fetchImpl: fakeFetch,
    env: {
      NOMINATIM_BASE_URL: 'https://nominatim.test',
      OSRM_BASE_URL: 'https://osrm.test',
      CHATBOT_GEO_USER_AGENT: 'TestBot/1.0',
    },
    sleep: async () => {},
  }
  const result = await executeBotToolAsync(
    'calcular_distancia_sedes',
    { direccion: 'Cuxibamba y Ancón' },
    geoContext,
    options
  )
  assert.equal(result.ok, true)
  const data = result.modelResult as {
    ubicacionAproximada: boolean
    sedes: Array<{ nombre: string; distanciaKm: number; tiempoAproxMin: number; esMasCercana: boolean }>
  }
  assert.equal(data.ubicacionAproximada, true)
  assert.deepEqual(data.sedes.map((sede) => sede.nombre), ['Centro', 'UTPL', 'Sur'])
  assert.deepEqual(data.sedes[0], {
    nombre: 'Centro',
    direccion: 'Av. Orillas del Zamora y Segundo Puertas Moreno, Loja',
    enlaceMapa: 'https://www.google.com/maps/search/?api=1&query=Av.%20Orillas%20del%20Zamora%20y%20Segundo%20Puertas%20Moreno%2C%20Loja',
    distanciaKm: 0.9,
    tiempoAproxMin: 2,
    esMasCercana: true,
  })
  assert.match(result.publicSummary ?? '', /Sedes más cercanas a "Cuxibamba y Ancón" \(ubicación aproximada\)/)
  assert.match(result.publicSummary ?? '', /Centro — 0\.9 km \(aprox\. 2 min en auto\)/)
  assert.match(result.publicSummary ?? '', /La más cercana es Centro/)
  assert.equal(requests.filter((url) => url.startsWith('https://nominatim.test')).length, 3)
  assert.equal(requests.filter((url) => url.startsWith('https://osrm.test')).length, 1)
  assert.equal(requests.some((url) => url.includes('tenantId')), false)
  // Las búsquedas quedan acotadas a Loja ciudad para no resolver referencias en otro cantón.
  assert.equal(
    requests.filter((url) => url.startsWith('https://nominatim.test')).every((url) => url.includes('bounded=1')),
    true
  )
  assert.equal(
    requests.filter((url) => url.startsWith('https://nominatim.test')).every((url) => url.includes('viewbox=')),
    true
  )

  // Regresión: "Juan José Peña y Mercadillo" debe resolverse en Loja ciudad, no en Puyango.
  const boundedRequests: string[] = []
  const boundedFetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    boundedRequests.push(url)
    if (url.startsWith('https://nominatim.test/search')) {
      const q = new URL(url).searchParams.get('q') || ''
      const bounded = new URL(url).searchParams.get('bounded') === '1'
      if (q.includes('Juan Jose Peña, Loja') || q.includes('Juan jose peña, Loja')) {
        return new Response(JSON.stringify([{ lat: '-3.9965789', lon: '-79.1992848', display_name: 'Juan Jose Peña, Loja' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (q.includes('mercadillo, Loja')) {
        return new Response(
          JSON.stringify([
            bounded
              ? { lat: '-4.0013764', lon: '-79.2022408', display_name: 'Alonso de Mercadillo, Loja' }
              : { lat: '-4.0233934', lon: '-79.9779191', display_name: 'Mercadillo, Puyango' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.startsWith('https://osrm.test/table/v1/driving/')) {
      return new Response(JSON.stringify({ code: 'Ok', distances: [[500, 4000, 2500]], durations: [[60, 300, 240]] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    throw new Error(`URL inesperada: ${url}`)
  }) as typeof fetch
  const boundedResult = await executeBotToolAsync(
    'calcular_distancia_sedes',
    { direccion: 'Juan jose peña y mercadillo' },
    geoContext,
    { ...options, fetchImpl: boundedFetch }
  )
  assert.equal(boundedResult.ok, true)
  const boundedData = boundedResult.modelResult as {
    sedes: Array<{ nombre: string; distanciaKm: number }>
  }
  assert.equal(boundedData.sedes[0].nombre, 'Centro')
  assert.equal(boundedData.sedes.find((sede) => sede.nombre === 'Centro')?.distanciaKm, 0.5)
  assert.equal(boundedRequests.some((url) => url.includes('bounded=1')), true)

  // Enlaces de Google Maps: coordenadas directas y enlaces cortos expandidos.
  const mapsRequests: string[] = []
  const mapsFetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    mapsRequests.push(url)
    if (url === 'https://maps.app.goo.gl/SDWVsCtBEJQsnWxZ7') {
      return {
        url: 'https://www.google.com/maps/place/Titanus+Fitness/@-3.9937509,-79.1998474,17z/data=abc',
        text: async () => '',
      } as unknown as Response
    }
    if (url.startsWith('https://osrm.test/table/v1/driving/')) {
      return new Response(JSON.stringify({ code: 'Ok', distances: [[500, 4000, 2500]], durations: [[60, 300, 240]] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    throw new Error(`URL inesperada: ${url}`)
  }) as typeof fetch
  const longMapsLink = await executeBotToolAsync(
    'calcular_distancia_sedes',
    { direccion: 'https://www.google.com/maps/place/Titanus+Fitness/@-3.9937509,-79.1998474,17z' },
    geoContext,
    { ...options, fetchImpl: mapsFetch }
  )
  assert.equal(longMapsLink.ok, true)
  assert.match(longMapsLink.publicSummary ?? '', /Sedes más cercanas a la ubicación compartida/)
  assert.doesNotMatch(longMapsLink.publicSummary ?? '', /https?:\/\//)
  assert.equal(mapsRequests.some((url) => url.includes('nominatim')), false)

  mapsRequests.length = 0
  const shortMapsLink = await executeBotToolAsync(
    'calcular_distancia_sedes',
    { direccion: 'Mira mi ubicación https://maps.app.goo.gl/SDWVsCtBEJQsnWxZ7' },
    geoContext,
    { ...options, fetchImpl: mapsFetch }
  )
  assert.equal(shortMapsLink.ok, true)
  assert.equal(mapsRequests[0], 'https://maps.app.goo.gl/SDWVsCtBEJQsnWxZ7')
  assert.equal(mapsRequests.some((url) => url.includes('nominatim')), false)
  assert.match(shortMapsLink.publicSummary ?? '', /Sedes más cercanas a la ubicación compartida/)
  const linksData = shortMapsLink.modelResult as { sedes: Array<{ nombre: string; distanciaKm: number }> }
  assert.equal(linksData.sedes[0].nombre, 'Centro')

  const missingAddress = await executeBotToolAsync('calcular_distancia_sedes', {}, geoContext, options)
  assert.equal(missingAddress.ok, false)
  assert.match(missingAddress.publicSummary ?? '', /Necesito la dirección/)

  const noLocation = await executeBotToolAsync(
    'calcular_distancia_sedes',
    { direccion: 'Loja' },
    {
      ...geoContext,
      catalog: buildOfficialCatalog(plans, branches, 'USD'),
    },
    {
      ...options,
      fetchImpl: (async () => new Response('[]', { status: 200 })) as typeof fetch,
    }
  )
  assert.equal(noLocation.ok, false)
  assert.match(noLocation.publicSummary ?? '', /No hay ubicaciones configuradas/)
})

test('consultar_informacion_general: información aprobada sin precios ni horarios', () => {
  const info = executeBotTool('consultar_informacion_general', {}, toolContext)
  assert.equal(info.ok, true)
  const data = info.modelResult as {
    informacion: { servicios: string[]; faq: Array<{ pregunta: string }> }
    nota: string
  }
  assert.deepEqual(data.informacion.servicios, ['Gimnasio y musculación', 'Bailoterapia', 'Calistenia', 'MMA'])
  assert.equal(data.informacion.faq[0].pregunta, '¿Tienen entrenadores?')
  assert.match(data.nota, /No contiene precios ni horarios oficiales/)
  assert.match(info.publicSummary ?? '', /Servicios:/)
  assert.doesNotMatch(info.publicSummary ?? '', /\$30/)

  const empty = executeBotTool('consultar_informacion_general', {}, { ...toolContext, generalInfo: null })
  assert.equal(empty.ok, false)
  assert.match(empty.publicSummary ?? '', /No hay información general aprobada/)
})

test('consultar_promociones: solo activas y vigentes en America/Guayaquil', () => {
  const out = executeBotTool('consultar_promociones', { sede: 'Centro' }, toolContext)
  assert.equal(out.ok, true)
  const outData = out.modelResult as { fecha: string; promociones: unknown[]; nota: string }
  assert.equal(outData.fecha, '2026-12-17')
  assert.equal(outData.promociones.length, 0)
  assert.match(outData.nota, /no modifican el precio oficial/)
  assert.match(outData.nota, /derivar_humano/)
  const promoPrompt = buildSystemPrompt(makeAiContext())
  assert.match(promoPrompt, /quiere usar, aprovechar, aplicar o inscribirse con una promoción/)
  assert.match(promoPrompt, /derivar_humano indicando en motivo que el cliente quiere acceder a una promoción/)

  const duringSettings: ChatbotSettings = {
    branches: [
      {
        ...settings.branches[0],
        promotions: [
          { title: 'Semana demo', description: 'Promo info', startDate: '2026-12-01', endDate: '2026-12-07', active: true },
          { title: 'Vencida', description: 'Vieja', startDate: '2026-11-01', endDate: '2026-11-30', active: true },
          { title: 'Apagada', description: 'No', startDate: '2026-12-01', endDate: '2026-12-31', active: false },
        ],
      },
    ],
    humanNotifyPhones: [],
  }
  const duringContext: BotToolContext = {
    ...toolContext,
    now: new Date('2026-12-05T15:00:00Z'),
    settings: duringSettings,
  }
  const during = executeBotTool('consultar_promociones', { sede: 'Centro' }, duringContext)
  const data = during.modelResult as { promociones: Array<{ titulo: string }> }
  assert.deepEqual(data.promociones.map((promo) => promo.titulo), ['Semana demo'])
  assert.match(during.publicSummary ?? '', /no modifican el precio oficial/)
  assert.equal(during.promotionsShown, true)
  assert.equal(executeBotTool('consultar_promociones', {}, toolContext).promotionsShown, undefined)

  // 2026-12-08 02:00 UTC todavía es 2026-12-07 en Ecuador: la promoción sigue vigente.
  const lateUtc: BotToolContext = { ...duringContext, now: new Date('2026-12-08T02:00:00Z') }
  const stillActive = executeBotTool('consultar_promociones', { sede: 'Centro' }, lateUtc)
  const stillData = stillActive.modelResult as { fecha: string; promociones: unknown[] }
  assert.equal(stillData.fecha, '2026-12-07')
  assert.equal(stillData.promociones.length, 1)
})

test('consultar_membresia, saldo y cashback: respuesta directa sin exponer datos al modelo', () => {
  const membership = executeBotTool('consultar_membresia', {}, toolContext)
  assert.equal(membership.ok, true)
  assert.match(membership.directReply ?? '', /activa/)
  assert.match(membership.directReply ?? '', /Vence el/)
  assert.equal(membership.modelResult, undefined)

  const saldo = executeBotTool('consultar_saldo', {}, toolContext)
  assert.equal(saldo.directReply, 'Tu saldo disponible es $42.50 USD.')
  assert.equal(saldo.modelResult, undefined)
  const cashback = executeBotTool('consultar_cashback', {}, toolContext)
  assert.equal(cashback.directReply, 'Tu cashback disponible es $42.50 USD.')

  const frozenContext: BotToolContext = {
    ...toolContext,
    customer: { ...toolContext.customer!, wallet: { balance: 42.5, frozen: true } },
  }
  const frozen = executeBotTool('consultar_saldo', {}, frozenContext)
  assert.match(frozen.directReply ?? '', /\$0\.00 USD/)
  assert.match(frozen.directReply ?? '', /congelado/)

  const grace = executeBotTool('consultar_membresia', {}, { ...toolContext, now: new Date('2027-01-10T15:00:00Z') })
  assert.match(grace.directReply ?? '', /período de gracia/)
  const expired = executeBotTool('consultar_membresia', {}, { ...toolContext, now: new Date('2027-03-10T15:00:00Z') })
  assert.match(expired.directReply ?? '', /inactiva/)

  const noCustomerContext: BotToolContext = { ...toolContext, customer: null }
  const noMembership = executeBotTool('consultar_membresia', {}, noCustomerContext)
  assert.match(noMembership.directReply ?? '', /No encontramos una membresía/)
  const noWallet = executeBotTool('consultar_saldo', {}, noCustomerContext)
  assert.match(noWallet.directReply ?? '', /No encontramos una billetera/)
})

test('derivar_privacidad y derivar_humano: control del servidor; reinicio solo por /reset', () => {
  const privacy = executeBotTool('derivar_privacidad', {}, { ...toolContext, customer: null })
  assert.equal(privacy.handoff, true)
  assert.equal(privacy.controlMode, 'PRIVACY_HOLD')
  assert.match(privacy.directReply ?? '', /Te derivamos con nuestro equipo de recepción/)
  assert.doesNotMatch(privacy.directReply ?? '', /inteligencia artificial/i)
  assert.equal(privacy.modelResult, undefined)

  const human = executeBotTool('derivar_humano', {}, toolContext)
  assert.equal(human.handoff, true)
  assert.equal(human.controlMode, 'HUMAN')
  assert.match(human.handoffReason ?? '', /solicitó atención humana/)

  const humanWithReason = executeBotTool(
    'derivar_humano',
    { motivo: 'El cliente pidió hablar con una persona' },
    toolContext
  )
  assert.equal(humanWithReason.controlMode, 'HUMAN')
  assert.equal(humanWithReason.handoffReason, 'ia: El cliente pidió hablar con una persona')

  // Baja de privacidad: pide confirmación solo si el cliente ya aceptó el aviso.
  const deletionAccepted = executeBotTool(
    'solicitar_baja_privacidad',
    {},
    { ...toolContext, privacyConsentStatus: 'ACCEPTED' }
  )
  assert.equal(deletionAccepted.handoff, true)
  assert.equal(deletionAccepted.controlMode, 'PRIVACY_CONFIRM')
  assert.match(deletionAccepted.directReply ?? '', /Responde SÍ para confirmar o NO para cancelar/)
  const deletionNotAccepted = executeBotTool(
    'solicitar_baja_privacidad',
    {},
    { ...toolContext, privacyConsentStatus: 'PENDING' }
  )
  assert.equal(deletionNotAccepted.handoff, true)
  assert.equal(deletionNotAccepted.controlMode, 'HUMAN')
  assert.match(deletionNotAccepted.directReply ?? '', /primero necesitas haber aceptado/)

  // La IA ya no puede reiniciar la conversación por su cuenta; solo /reset determinista.
  const resetTool = executeBotTool('reiniciar_conversacion', {}, toolContext)
  assert.equal(resetTool.ok, false)

  const unknown = executeBotTool('borrar_todo', {}, toolContext)
  assert.equal(unknown.ok, false)
})

test('editar_privacidad: enlace personal de edición solo para un aviso ya aceptado', async () => {
  const editUrl = 'https://titanusfitness.com/privacidad?t=tokenEdicion1234567890abcdef'
  const accepted = await executeBotToolAsync(
    'editar_privacidad',
    {},
    {
      ...toolContext,
      privacyConsentStatus: 'ACCEPTED',
      requestPrivacyEditLink: async () => ({ ok: true, message: `Aquí tienes tu enlace: ${editUrl}` }),
    }
  )
  assert.equal(accepted.ok, true)
  assert.equal(accepted.handoff, undefined)
  assert.equal(accepted.controlMode, undefined)
  assert.match(accepted.directReply ?? '', /privacidad\?t=/)

  const notAccepted = await executeBotToolAsync(
    'editar_privacidad',
    {},
    {
      ...toolContext,
      privacyConsentStatus: 'PENDING',
      requestPrivacyEditLink: async () => ({ ok: true, message: 'no debería usarse' }),
    }
  )
  assert.equal(notAccepted.handoff, true)
  assert.equal(notAccepted.controlMode, 'HUMAN')
  assert.match(notAccepted.directReply ?? '', /No tienes un aviso de privacidad aceptado/)

  const failed = await executeBotToolAsync(
    'editar_privacidad',
    {},
    {
      ...toolContext,
      privacyConsentStatus: 'ACCEPTED',
      requestPrivacyEditLink: async () => ({ ok: false, reason: 'not_configured' }),
    }
  )
  assert.equal(failed.handoff, true)
  assert.equal(failed.controlMode, 'HUMAN')
  assert.match(failed.directReply ?? '', /No pude generar tu enlace de privacidad/)
})

test('IA con herramientas: prompt sin catálogo ni datos de socio y parseo compatible', () => {
  const prompt = buildSystemPrompt(makeAiContext())
  assert.match(prompt, /consultar_planes/)
  assert.match(prompt, /No tienes acceso directo a saldos/)
  assert.match(prompt, /Nunca inventes/)
  assert.match(prompt, /en el mismo turno llama a derivar_privacidad \(o a editar_privacidad si el cliente ya aceptó y solo quiere cambiar sus usos\) y a las herramientas comerciales/)
  assert.match(prompt, /pide revisar, cambiar, quitar, desmarcar o retirar sus autorizaciones o usos de privacidad.*usa editar_privacidad/)
  assert.match(prompt, /en el mismo turno llama a derivar_humano y a las herramientas comerciales/)
  assert.match(prompt, /solicitar_baja_privacidad/)
  assert.match(prompt, /Mensualidad Estándar \(plan base\)/)
  assert.match(prompt, /nunca unifiques ni inventes precios/)
  assert.match(prompt, /Plan de pareja y su precio oficial total/)
  assert.match(prompt, /No dividas ni calcules el precio por persona/)
  assert.match(prompt, /derivar_humano indicando en motivo/)
  assert.match(prompt, /iniciar_inscripcion/)
  assert.match(prompt, /calcular_distancia_sedes/)
  assert.match(prompt, /No inventes distancias ni tiempos/)
  assert.match(prompt, /No muestres coordenadas, latitud\/longitud/)
  assert.match(prompt, /no uses una plantilla fija/)
  assert.match(prompt, /primer mensaje de la conversación preséntate siempre como el asistente de Gimnasio Demo/)
  const promptWithCorrection = buildSystemPrompt(
    makeAiContext({ correctionNote: 'No dividas el precio por persona.' })
  )
  assert.match(promptWithCorrection, /Corrección obligatoria para este intento: No dividas el precio por persona\./)
  const promptWithSummary = buildSystemPrompt(
    makeAiContext({
      summary: {
        tema: 'Planes',
        sede: 'Centro',
        planConsultado: 'Mensual',
        opcionesMostradas: ['Mensual', 'Trimestral'],
        eleccionExplicita: null,
        preguntaPendiente: 'duración',
      },
    })
  )
  assert.match(promptWithSummary, /Contexto comercial previo/)
  assert.match(promptWithSummary, /opcionesMostradas/)
  const promptWithCorrections = buildSystemPrompt(
    makeAiContext({
      corrections: ['Si preguntan por sauna, responde que no contamos con sauna.'],
    })
  )
  assert.match(promptWithCorrections, /Correcciones aprobadas por el administrador/)
  assert.match(promptWithCorrections, /Si preguntan por sauna, responde que no contamos con sauna\./)
  assert.match(promptWithCorrections, /nunca cambies precios oficiales de planes/)
  const promptWithEnrollmentHelp = buildSystemPrompt(
    makeAiContext({
      enrollmentHelp: { step: 'CEDULA', prompt: 'Escribe tu cédula ecuatoriana (10 dígitos, solo números).' },
    })
  )
  assert.match(promptWithEnrollmentHelp, /pre-inscripción guiada/)
  assert.match(promptWithEnrollmentHelp, /Paso pendiente \(CEDULA\)/)
  assert.match(promptWithEnrollmentHelp, /no llames a iniciar_inscripcion/)
  assert.match(prompt, /no vuelvas a pedir sede, plan, nombre u otro dato/)
  const promptWithCollected = buildSystemPrompt(
    makeAiContext({
      enrollmentHelp: {
        step: 'CEDULA',
        prompt: 'Escribe tu cédula ecuatoriana (10 dígitos, solo números).',
        collected: 'sede: Centro; plan: Mensual; nombres: Juan Carlos; cédula: pendiente',
      },
    })
  )
  assert.match(promptWithCollected, /Datos ya capturados en el borrador: sede: Centro/)
  assert.match(promptWithCollected, /No vuelvas a pedir esos datos/)
  assert.doesNotMatch(prompt, /"price":"30\.00"/)
  assert.doesNotMatch(prompt, /\bCentro\b/)
  assert.doesNotMatch(prompt, /42\.50/)
  assert.doesNotMatch(prompt, /Ana García/)

  assert.deepEqual(parseAiResponse('{"reply":"Hola","handoff":false}'), { reply: 'Hola', handoff: false })
  assert.deepEqual(parseAiResponse('{"reply":"Te derivo","handoff":true}'), { reply: 'Te derivo', handoff: true })
  assert.throws(() => parseAiResponse('no es json'))
  assert.throws(() => parseAiResponse('{"reply":""}'))
})

test('IA con herramientas: loop de tool calling, respuesta sensible directa y proveedores', async () => {
  const savedEnv = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    CHATBOT_AI_PROVIDER: process.env.CHATBOT_AI_PROVIDER,
  }
  const restoreEnv = () => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }

  // Sin clave de IA: deriva a recepción sin llamar al proveedor.
  delete process.env.OPENAI_API_KEY
  delete process.env.GROQ_API_KEY
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.CHATBOT_AI_PROVIDER
  try {
    const fallback = await generateBotReply(makeAiContext({ message: 'hola' }))
    assert.equal(fallback.handoff, true)
    assert.equal(fallback.controlMode, 'HUMAN')
    assert.match(fallback.reply, /recepción/)
  } finally {
    restoreEnv()
  }

  // Groq con tools: el modelo llama consultar_planes, recibe datos oficiales y responde.
  process.env.CHATBOT_AI_PROVIDER = 'groq'
  process.env.GROQ_API_KEY = 'test-groq-key'
  try {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    let call = 0
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      requests.push({ url: String(input), body })
      call += 1
      if (call === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_1',
                      type: 'function',
                      function: { name: 'consultar_planes', arguments: '{"sede":"Centro"}' },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: 'En Centro el plan Mensual cuesta USD 30.00 y el Trimestral USD 75.50.',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as typeof fetch

    const result = await generateBotReply(makeAiContext(), fakeFetch)
    assert.equal(result.reply, 'En Centro el plan Mensual cuesta USD 30.00 y el Trimestral USD 75.50.')
    assert.equal(result.handoff, false)
    assert.equal(requests.length, 2)
    assert.match(requests[0].url, /^https:\/\/api\.groq\.com\/openai\/v1\/chat\/completions$/)
    assert.equal((requests[0].body.tools as unknown[]).length, 14)
    assert.equal(requests[0].body.response_format, undefined)

    const firstPayload = JSON.stringify(requests[0].body)
    assert.equal(firstPayload.includes('30.00'), false)
    assert.equal(firstPayload.includes('42.50'), false)
    assert.equal(firstPayload.includes('Ana García'), false)
    assert.equal(firstPayload.includes('customerName'), false)
    assert.equal(firstPayload.includes('membershipExpiry'), false)
    assert.equal(JSON.stringify(requests[1].body).includes('Ana García'), false)

    const secondMessages = requests[1].body.messages as Array<{ role: string; content?: string | null }>
    const toolMessage = secondMessages.find((message) => message.role === 'tool')
    assert.ok(toolMessage)
    assert.match(toolMessage.content ?? '', /"precio":"30\.00"/)
    assert.match(toolMessage.content ?? '', /"sede":"Centro"/)
  } finally {
    restoreEnv()
  }

  // Herramienta sensible: el saldo se responde en el servidor y no vuelve al modelo.
  process.env.CHATBOT_AI_PROVIDER = 'groq'
  process.env.GROQ_API_KEY = 'test-groq-key'
  try {
    let calls = 0
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1
      const payload = String(init?.body ?? '{}')
      assert.equal(payload.includes('42.50'), false)
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  { id: 'call_saldo', type: 'function', function: { name: 'consultar_saldo', arguments: '{}' } },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as typeof fetch

    const result = await generateBotReply(makeAiContext({ message: '¿Cuánto saldo tengo?' }), fakeFetch)
    assert.equal(calls, 1)
    assert.equal(result.reply, 'Tu saldo disponible es $42.50 USD.')
    assert.equal(result.serverAuthored, true)
    assert.equal(result.handoff, false)
  } finally {
    restoreEnv()
  }

  // Derivaciones y reinicio por herramienta: una sola llamada y control determinista.
  for (const scenario of [
    { name: 'derivar_humano', handoff: true, controlMode: 'HUMAN' as const, reset: false },
    { name: 'derivar_privacidad', handoff: true, controlMode: 'PRIVACY_HOLD' as const, reset: false },
  ]) {
    process.env.CHATBOT_AI_PROVIDER = 'groq'
    process.env.GROQ_API_KEY = 'test-groq-key'
    try {
      let calls = 0
      const fakeFetch = (async () => {
        calls += 1
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    { id: `call_${scenario.name}`, type: 'function', function: { name: scenario.name, arguments: '{}' } },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }) as typeof fetch
      const result = await generateBotReply(makeAiContext(), fakeFetch)
      assert.equal(calls, 1)
      assert.equal(result.handoff, scenario.handoff)
      assert.equal(result.controlMode, scenario.controlMode)
      assert.equal(result.reset === true, scenario.reset)
      assert.equal(result.serverAuthored, true)
    } finally {
      restoreEnv()
    }
  }

  // Error del proveedor (p. ej. tool_use_failed 400): no dejar al usuario sin respuesta, derivar a recepción.
  process.env.CHATBOT_AI_PROVIDER = 'groq'
  process.env.GROQ_API_KEY = 'test-groq-key'
  try {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 'tool_use_failed', message: 'parameters did not match schema' } }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch
    const result = await generateBotReply(makeAiContext(), fakeFetch)
    assert.equal(result.handoff, true)
    assert.equal(result.controlMode, 'HUMAN')
    assert.equal(result.serverAuthored, true)
    assert.match(result.reply, /recepción/)
    assert.equal(result.handoffSource, 'provider_error')
    assert.equal(result.diagnostic?.kind, 'AI_ERROR')
    assert.equal(result.diagnostic?.reason, 'http_error')
    assert.equal(result.diagnostic?.details?.status, 400)
  } finally {
    restoreEnv()
  }

  // Respuesta final inválida del proveedor: deriva, registra diagnóstico y no deja al cliente sin respuesta.
  process.env.CHATBOT_AI_PROVIDER = 'deepseek'
  process.env.DEEPSEEK_API_KEY = 'test-deepseek-key'
  try {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: '{"reply":' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch
    const result = await generateBotReply(makeAiContext({ message: '¿Tienen plan de pareja?' }), fakeFetch)
    assert.equal(result.handoff, true)
    assert.equal(result.controlMode, 'HUMAN')
    assert.equal(result.diagnostic?.kind, 'AI_ERROR')
    assert.equal(result.diagnostic?.reason, 'invalid_response')
    assert.equal(result.handoffSource, 'invalid_response')
  } finally {
    restoreEnv()
  }

  // Motivo de derivación desde la herramienta: queda disponible para el log de incidencias.
  process.env.CHATBOT_AI_PROVIDER = 'deepseek'
  process.env.DEEPSEEK_API_KEY = 'test-deepseek-key'
  try {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_humano_motivo',
                    type: 'function',
                    function: {
                      name: 'derivar_humano',
                      arguments: '{"motivo":"El cliente pidió hablar con una persona"}',
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch
    const result = await generateBotReply(makeAiContext({ message: 'Quiero hablar con una persona' }), fakeFetch)
    assert.equal(result.controlMode, 'HUMAN')
    assert.equal(result.handoffSource, 'ai_tool')
    assert.equal(result.handoffReason, 'ia: El cliente pidió hablar con una persona')
  } finally {
    restoreEnv()
  }

  // Cambio futuro a OpenAI solo cambiando variables de entorno.
  process.env.CHATBOT_AI_PROVIDER = 'openai'
  process.env.OPENAI_API_KEY = 'test-openai-key'
  try {
    let requestedUrl = ''
    const fakeFetch = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input)
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"reply":"Hola","handoff":false}' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as typeof fetch
    const result = await generateBotReply(makeAiContext({ message: 'hola' }), fakeFetch)
    assert.match(requestedUrl, /^https:\/\/api\.openai\.com\/v1\/chat\/completions$/)
    assert.equal(result.reply, 'Hola')
    assert.equal(result.handoff, false)
  } finally {
    restoreEnv()
  }

  // DeepSeek (endpoint compatible con OpenAI) con tool calling.
  process.env.CHATBOT_AI_PROVIDER = 'deepseek'
  process.env.DEEPSEEK_API_KEY = 'test-deepseek-key'
  try {
    let requestedUrl = ''
    let requestBody: Record<string, unknown> = {}
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrl = String(input)
      requestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Hola desde DeepSeek' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as typeof fetch
    const result = await generateBotReply(makeAiContext({ message: 'hola' }), fakeFetch)
    assert.match(requestedUrl, /^https:\/\/api\.deepseek\.com\/chat\/completions$/)
    assert.equal(requestBody.model, 'deepseek-chat')
    assert.equal((requestBody.tools as unknown[]).length, 14)
    assert.equal(result.reply, 'Hola desde DeepSeek')
    assert.equal(result.handoff, false)
  } finally {
    restoreEnv()
  }
})

test('mensajes mixtos: privacidad o humano + consulta comercial en una sola respuesta', async () => {
  const savedEnv = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    CHATBOT_AI_PROVIDER: process.env.CHATBOT_AI_PROVIDER,
  }
  const restoreEnv = () => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  const ok = (message: Record<string, unknown>) =>
    new Response(JSON.stringify({ choices: [{ message }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })

  process.env.CHATBOT_AI_PROVIDER = 'groq'
  process.env.GROQ_API_KEY = 'test-groq-key'
  try {
    // Mismo turno: privacidad + horario -> una respuesta con acuse de privacidad y horario oficial.
    let calls = 0
    const privacyAndHours = (async () => {
      calls += 1
      return ok({
        content: null,
        tool_calls: [
          { id: 'call_priv', type: 'function', function: { name: 'derivar_privacidad', arguments: '{}' } },
          { id: 'call_hor', type: 'function', function: { name: 'consultar_horarios', arguments: '{"sede":"Centro"}' } },
        ],
      })
    }) as typeof fetch
    const privacyMixed = await generateBotReply(
      makeAiContext({ message: 'Retiren la foto de mi hija y díganme el horario de Centro' }),
      privacyAndHours
    )
    assert.equal(calls, 1)
    assert.equal(privacyMixed.handoff, true)
    assert.equal(privacyMixed.controlMode, 'PRIVACY_HOLD')
    assert.equal(privacyMixed.serverAuthored, true)
    assert.match(privacyMixed.reply, /solicitud de privacidad/i)
    assert.match(privacyMixed.reply, /Horarios de Centro/)
    assert.match(privacyMixed.reply, /Lunes/)
    assert.ok(privacyMixed.reply.indexOf('privacidad') < privacyMixed.reply.indexOf('Horarios de Centro'))

    // Mismo turno: humano + planes -> una respuesta con acuse humano y planes oficiales.
    const humanAndPlans = (async () =>
      ok({
        content: null,
        tool_calls: [
          { id: 'call_hum', type: 'function', function: { name: 'derivar_humano', arguments: '{}' } },
          { id: 'call_plan', type: 'function', function: { name: 'consultar_planes', arguments: '{"sede":"Centro"}' } },
        ],
      })) as typeof fetch
    const humanMixed = await generateBotReply(
      makeAiContext({ message: 'Quiero quejarme y también saber los precios de Centro' }),
      humanAndPlans
    )
    assert.equal(humanMixed.handoff, true)
    assert.equal(humanMixed.controlMode, 'HUMAN')
    assert.equal(humanMixed.serverAuthored, true)
    assert.match(humanMixed.reply, /recepción/)
    assert.match(humanMixed.reply, /Planes oficiales de Centro/)
    assert.match(humanMixed.reply, /Mensual/)

    // Varias rondas: primero consulta comercial, luego derivación -> no se pierde la respuesta comercial.
    let round = 0
    const multiRound = (async () => {
      round += 1
      if (round === 1) {
        return ok({
          content: null,
          tool_calls: [
            { id: 'call_hor_2', type: 'function', function: { name: 'consultar_horarios', arguments: '{"sede":"Centro"}' } },
          ],
        })
      }
      return ok({
        content: null,
        tool_calls: [
          { id: 'call_priv_2', type: 'function', function: { name: 'derivar_privacidad', arguments: '{}' } },
        ],
      })
    }) as typeof fetch
    const multiMixed = await generateBotReply(
      makeAiContext({ message: 'Bórrenme los datos y díganme el horario' }),
      multiRound
    )
    assert.equal(round, 2)
    assert.equal(multiMixed.handoff, true)
    assert.equal(multiMixed.controlMode, 'PRIVACY_HOLD')
    assert.match(multiMixed.reply, /solicitud de privacidad/i)
    assert.match(multiMixed.reply, /Horarios de Centro/)

    // Si aparecen ambas derivaciones, prevalece la retención de privacidad.
    const bothHandoffs = (async () =>
      ok({
        content: null,
        tool_calls: [
          { id: 'call_h_1', type: 'function', function: { name: 'derivar_humano', arguments: '{}' } },
          { id: 'call_p_1', type: 'function', function: { name: 'derivar_privacidad', arguments: '{}' } },
        ],
      })) as typeof fetch
    const both = await generateBotReply(makeAiContext(), bothHandoffs)
    assert.equal(both.controlMode, 'PRIVACY_HOLD')
    assert.equal(both.handoff, true)
  } finally {
    restoreEnv()
  }
})

test('LLM2: resumen estructurado sin datos sensibles y tolerancia a fallos', async () => {
  const valid = parseConversationSummary({
    tema: 'Consulta de planes',
    sede: 'Centro',
    planConsultado: 'Mensual',
    opcionesMostradas: ['Mensual', 'Trimestral', 'Mensual'],
    eleccionExplicita: 'Trimestral',
    preguntaPendiente: '¿Tiene cashback?',
  })
  assert.deepEqual(valid, {
    tema: 'Consulta de planes',
    sede: 'Centro',
    planConsultado: 'Mensual',
    opcionesMostradas: ['Mensual', 'Trimestral'],
    eleccionExplicita: 'Trimestral',
    preguntaPendiente: '¿Tiene cashback?',
  })
  // No guarda teléfonos, cédulas, enlaces, correos ni precios.
  const sanitized = parseConversationSummary({
    tema: 'Llamar al 0998765432',
    sede: 'https://ejemplo.com',
    planConsultado: 'Plan de $30',
    opcionesMostradas: ['correo@ejemplo.com', 'Plan Anual'],
    eleccionExplicita: 'cédula 1712345678',
    preguntaPendiente: null,
  })
  assert.deepEqual(sanitized, {
    tema: null,
    sede: null,
    planConsultado: null,
    opcionesMostradas: ['Plan Anual'],
    eleccionExplicita: null,
    preguntaPendiente: null,
  })
  assert.equal(parseConversationSummary('{mal json'), null)
  assert.equal(parseConversationSummary({ tema: null, opcionesMostradas: [] }), null)

  let seenUrl = ''
  let seenBody: Record<string, unknown> = {}
  const fakeFetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    seenUrl = String(url)
    seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: '```json\n{"tema":"Horarios","sede":"Sur","planConsultado":null,"opcionesMostradas":[],"eleccionExplicita":null,"preguntaPendiente":"Horario del sábado"}\n```',
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }) as typeof fetch
  const generated = await generateConversationSummary(
    {
      previousSummary: valid,
      history: [{ role: 'user', content: '¿A qué hora abren el sábado en Sur?' }],
      userMessage: '¿A qué hora abren el sábado en Sur?',
      assistantReply: 'Los sábados abrimos de 08:00 a 17:00.',
    },
    { fetchImpl: fakeFetch, env: { CHATBOT_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'test-key' } }
  )
  assert.equal(seenUrl, 'https://api.deepseek.com/chat/completions')
  assert.equal(seenBody.model, 'deepseek-chat')
  assert.equal(seenBody.temperature, 0)
  assert.match(JSON.stringify(seenBody.messages), /NO incluyas nombres de personas/)
  assert.deepEqual(generated, {
    tema: 'Horarios',
    sede: 'Sur',
    planConsultado: null,
    opcionesMostradas: [],
    eleccionExplicita: null,
    preguntaPendiente: 'Horario del sábado',
  })

  const failing = await generateConversationSummary(
    { history: [], userMessage: 'hola', assistantReply: 'hola' },
    {
      fetchImpl: (async () => new Response('error', { status: 500 })) as typeof fetch,
      env: { CHATBOT_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'test-key' },
    }
  )
  assert.equal(failing, null)
})

test('registro de errores del bot: guarda la incidencia y no falla si la base no responde', async () => {
  const saved: Array<Record<string, unknown>> = []
  const fakeDb = {
    chatbotIncidentLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        saved.push(data)
        return data
      },
    },
  }
  const now = new Date('2026-12-24T02:37:46.000Z')
  await logChatbotIncident(
    {
      tenantId: 'tenant-demo',
      instanceName: 'FitZone Demo',
      conversationKey: 'conv-key',
      remoteJid: '593963410409@s.whatsapp.net',
      kind: 'GUARDRAIL',
      reason: 'invented_price',
      summary: 'La IA respondió con un monto no oficial: 27.5.',
      userMessage: '¿Tienen plan de pareja?',
      aiRawReply: 'El plan de pareja cuesta $55 y sale $27.50 por persona.',
      details: { unknownAmounts: [27.5], handoffMode: 'HUMAN' },
    },
    fakeDb as any,
    now
  )
  assert.equal(saved.length, 1)
  assert.equal(saved[0].kind, 'GUARDRAIL')
  assert.equal(saved[0].reason, 'invented_price')
  assert.equal(saved[0].aiRawReply, 'El plan de pareja cuesta $55 y sale $27.50 por persona.')
  assert.equal((saved[0].details as Record<string, unknown>).handoffMode, 'HUMAN')
  assert.equal(saved[0].createdAt, now)

  const failingDb = {
    chatbotIncidentLog: {
      create: async () => {
        throw new Error('base caida')
      },
    },
  }
  await logChatbotIncident(
    {
      tenantId: 'tenant-demo',
      instanceName: 'FitZone Demo',
      conversationKey: 'conv-key',
      remoteJid: '593963410409@s.whatsapp.net',
      kind: 'HANDOFF_HUMAN',
      reason: 'ia_solicito_humano',
    },
    failingDb as any,
    now
  )
})

test('purga física de 720 h: no borra a 719:59:59 y borra a 720:00:00', async () => {
  const start = new Date('2026-01-01T00:00:00.000Z')
  const expiry = new Date(start.getTime() + 720 * 60 * 60 * 1000)
  const rows = [
    { id: 'vencida', expiresAt: expiry },
    { id: 'vigente', expiresAt: new Date(expiry.getTime() + 1) },
    { id: 'privacidad', expiresAt: null as Date | null },
  ]
  const fakeDb = {
    chatbotConversation: {
      deleteMany: async ({ where }: { where: { expiresAt: { not: null; lte: Date } } }) => {
        const limit = where.expiresAt.lte
        const expired = rows.filter((row) => where.expiresAt.not === null && row.expiresAt && row.expiresAt <= limit)
        for (const row of expired) {
          const index = rows.findIndex((item) => item.id === row.id)
          if (index >= 0) rows.splice(index, 1)
        }
        return { count: expired.length }
      },
    },
  }
  const before = await purgeExpiredConversations(
    new Date(start.getTime() + 719 * 60 * 60 * 1000 + 59 * 60 * 1000 + 59 * 1000),
    fakeDb as any
  )
  assert.equal(before.deletedConversations, 0)
  const at720 = await purgeExpiredConversations(expiry, fakeDb as any)
  assert.equal(at720.deletedConversations, 1)
  assert.deepEqual(rows.map((row) => row.id), ['vigente', 'privacidad'])
})

test('audio: marcador técnico sin audio y transcripción Gemini', async () => {
  const marker = encodeAudioMarker({ messageId: 'AUDIO-123', mimeType: 'audio/ogg; codecs=opus' })
  assert.equal(isAudioMarker(marker), true)
  assert.deepEqual(decodeAudioMarker(marker), { messageId: 'AUDIO-123', mimeType: 'audio/ogg; codecs=opus' })
  assert.equal(decodeAudioMarker('texto normal'), null)
  assert.equal(isAudioMarker('texto normal'), false)
  assert.equal(JSON.stringify(marker).includes('base64'), false)

  const savedKey = process.env.GEMINI_API_KEY
  delete process.env.GEMINI_API_KEY
  try {
    const noKey = await transcribeAudioWithGemini({ base64: 'QUJD', mimeType: 'audio/ogg' }, fetch, {})
    assert.equal(noKey.ok, false)
    assert.match(noKey.error, /GEMINI_API_KEY/)
  } finally {
    if (savedKey !== undefined) process.env.GEMINI_API_KEY = savedKey
  }

  let requestUrl = ''
  let requestBody: Record<string, unknown> = {}
  const headersSeen: Record<string, string> = {}
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestUrl = String(input)
    requestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    Object.assign(headersSeen, init?.headers as Record<string, string>)
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hola desde una nota de voz' }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }) as typeof fetch
  const result = await transcribeAudioWithGemini(
    { base64: 'QUJD', mimeType: 'audio/ogg; codecs=opus' },
    fakeFetch,
    { GEMINI_API_KEY: 'test-gemini-key' }
  )
  assert.deepEqual(result, { ok: true, text: 'Hola desde una nota de voz' })
  assert.match(requestUrl, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/)
  assert.equal(headersSeen['x-goog-api-key'], 'test-gemini-key')
  const contents = requestBody.contents as Array<{ parts: Array<{ inline_data?: { mime_type: string; data: string } }> }>
  assert.deepEqual(contents[0].parts[0].inline_data, { mime_type: 'audio/ogg', data: 'QUJD' })
})

test('aviso de privacidad: enlace personalizado, hash y mensaje', () => {
  const token = 'abcDEF1234567890_-xyzABCDEFGHIJKLMNOPQRSTUV'
  const hash = hashPrivacyToken(token)
  assert.equal(hash.length, 64)
  assert.equal(hash, hashPrivacyToken(token))
  assert.notEqual(hash, hashPrivacyToken(token + 'x'))

  assert.equal(resolvePrivacyPortalUrl({}), null)
  assert.equal(resolvePrivacyPortalUrl({ CHATBOT_PRIVACY_PORTAL_URL: 'http://example.com/privacidad' }), null)
  assert.equal(resolvePrivacyPortalUrl({ CHATBOT_PRIVACY_PORTAL_URL: 'https://user:pass@example.com/privacidad' }), null)
  assert.equal(
    resolvePrivacyPortalUrl({ CHATBOT_PRIVACY_PORTAL_URL: 'http://localhost:3001/privacidad' }),
    'http://localhost:3001/privacidad'
  )
  const base = resolvePrivacyPortalUrl({ CHATBOT_PRIVACY_PORTAL_URL: 'https://titanusfitness.com/privacidad' })
  assert.equal(base, 'https://titanusfitness.com/privacidad')

  const url = buildPrivacyNoticeUrl(base!, token)
  assert.equal(url, `https://titanusfitness.com/privacidad?t=${token}`)
  const message = buildPrivacyNoticeMessage(url)
  assert.match(message, /aviso de privacidad/i)
  assert.ok(message.includes(url))
})

test('consentimiento de privacidad: cliente con cédula vs lead y confirmación de baja', async () => {
  // Solo un cliente con cédula válida requiere aceptación; un lead (sin cédula) no.
  assert.equal(isPrivacyClient({ cedula: '1712345678' }), true)
  assert.equal(isPrivacyClient({ cedula: null }), false)
  assert.equal(isPrivacyClient({ cedula: '' }), false)
  assert.equal(isPrivacyClient({ cedula: '123' }), false)
  assert.equal(isPrivacyClient(null), false)

  assert.equal(classifyPrivacyConfirmation('Sí'), 'CONFIRM')
  assert.equal(classifyPrivacyConfirmation('sí, estoy seguro'), 'CONFIRM')
  assert.equal(classifyPrivacyConfirmation('BORRA TODO'), 'CONFIRM')
  assert.equal(classifyPrivacyConfirmation('confirmo'), 'CONFIRM')
  assert.equal(classifyPrivacyConfirmation('No'), 'CANCEL')
  assert.equal(classifyPrivacyConfirmation('no estoy seguro'), 'CANCEL')
  assert.equal(classifyPrivacyConfirmation('mejor no'), 'CANCEL')
  assert.equal(classifyPrivacyConfirmation('¿qué pasa?'), 'UNKNOWN')
  assert.equal(classifyPrivacyConfirmation(''), 'UNKNOWN')
  assert.match(NOTICE_DELETE_CONFIRM_PROMPT, /Responde SÍ para confirmar o NO para cancelar/)

  // Salvaguarda de baja: el caso real del 2026-12-21 debe pedir confirmación, no derivar.
  for (const phrase of [
    'Ya no quiero que usen mis datos, quiero que borren todo por favor',
    'ya no quiero que usen mis datos',
    'dejen de usar mis datos',
    'borren todo',
    'eliminen mis datos personales',
    'quiero que borren todo por favor',
    'quiero que eliminen mi información',
    'den de baja mis datos',
    'quiero revocar mi consentimiento',
  ]) {
    assert.equal(isPrivacyDeletionRequest(phrase), true, `debía detectar: ${phrase}`)
  }
  for (const phrase of [
    'Quiero darme de baja',
    'Quiero darme de baja de la membresía',
    '¿Cuánto cuesta el plan mensual?',
    'Retiren mi foto de los anuncios',
    'Quiero cancelar mi membresía',
    'foto',
    'quiero una foto',
    '¿tienen fotos del gimnasio?',
    'Quiero cambiar mis autorizaciones de privacidad',
  ]) {
    assert.equal(isPrivacyDeletionRequest(phrase), false, `no debía detectar: ${phrase}`)
  }

  // Borrado de constancias en landing (Fase 3B): requiere secreto compartido y URL del portal.
  const noConfig = await eraseLandingPrivacyResponses({ tenantId: 't1', customerId: 'c1', env: {} })
  assert.equal(noConfig.status, 'skipped_not_configured')
  assert.equal(noConfig.deleted, 0)
})

test('Fase 3B: borrado de constancias en landing por endpoint interno autenticado', async () => {
  const secret = 'e'.repeat(48)
  const env = {
    CHATBOT_PRIVACY_PORTAL_URL: 'https://titanusfitness.com/privacidad',
    CHATBOT_PRIVACY_ERASE_SECRET: secret,
  }
  let seenUrl = ''
  let seenInit: RequestInit | undefined
  const fakeFetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    seenUrl = String(url)
    seenInit = init
    return new Response(JSON.stringify({ success: true, deleted: 2 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
  const result = await eraseLandingPrivacyResponses({
    tenantId: 'tenant-1',
    customerId: 'cust-1',
    env,
    fetchImpl: fakeFetch,
  })
  assert.equal(seenUrl, 'https://titanusfitness.com/api/privacy-portal')
  assert.equal(seenInit?.method, 'DELETE')
  assert.equal((seenInit?.headers as Record<string, string>).Authorization, `Bearer ${secret}`)
  assert.deepEqual(JSON.parse(String(seenInit?.body)), { tenantId: 'tenant-1', customerId: 'cust-1' })
  assert.deepEqual(result, { status: 'erased', deleted: 2 })

  const failing = await eraseLandingPrivacyResponses({
    tenantId: 'tenant-1',
    customerId: 'cust-1',
    env,
    fetchImpl: (async () =>
      new Response(JSON.stringify({ message: 'No autorizado.' }), { status: 401 })) as typeof fetch,
  })
  assert.deepEqual(failing, { status: 'failed', deleted: 0 })
})

test('credencial de chatbot: hash, prefijo y lectura Bearer', () => {
  const key = generateChatbotApiKey()
  assert.match(key.raw, /^cbt_/)
  assert.equal(key.hash.length, 64)
  assert.equal(key.hash, hashChatbotApiKey(key.raw))
  assert.equal(key.last4, key.raw.slice(-4))
  assert.notEqual(key.raw, key.hash)

  const req = new Request('http://localhost', { headers: { authorization: `Bearer ${key.raw}` } })
  assert.equal(readBearerToken(req), key.raw)
  assert.equal(readBearerToken(new Request('http://localhost')), null)
  assert.equal(readBearerToken(new Request('http://localhost', { headers: { authorization: 'Basic x' } })), null)
})

test('botones nativos del chatbot: menú, sede, planes, pago, banco y privacidad (ids = texto natural)', () => {
  const menu = buildMainMenuInteractive()
  assert.equal(menu.type, 'list')
  if (menu.type !== 'list') throw new Error('menú debe ser lista')
  assert.ok(menu.rows.length <= 10)
  assert.ok(menu.rows.some((row) => row.id === 'Quiero inscribirme'))

  const sede = buildEnrollmentStepInteractive({ step: 'SEDE', catalog: baseCatalog })
  assert.equal(sede?.type, 'button')
  if (sede?.type !== 'button') throw new Error('sede debe ser botones')
  assert.deepEqual(
    sede.buttons.map((btn) => btn.id),
    baseCatalog.branches.slice(0, 3).map((branch) => branch.name)
  )
  assert.equal(resolveEnrollmentBranch(baseCatalog, sede.buttons[0].id)?.id, 'b-centro')
  assert.ok(sede.buttons.every((btn) => btn.title.length <= 20))

  const plan = buildEnrollmentStepInteractive({ step: 'PLAN', catalog: baseCatalog, branchId: 'b-centro' })
  assert.equal(plan?.type, 'list')
  if (plan?.type !== 'list') throw new Error('plan debe ser lista')
  const firstPlanRow = plan.rows[0]
  assert.equal(matchEnrollmentPlan(baseCatalog.branches.find((b) => b.id === 'b-centro')!, firstPlanRow.id)?.id, 'p-centro-mensual')
  assert.match(firstPlanRow.description ?? '', /USD 30\.00 · 30 días/)
  assert.ok(plan.rows.some((row) => isEnrollmentCancel(row.id)))
  assert.ok(plan.rows.every((row) => row.title.length <= 24))

  const pago = buildEnrollmentStepInteractive({ step: 'PAGO', catalog: baseCatalog })
  assert.equal(pago?.type, 'button')
  if (pago?.type !== 'button') throw new Error('pago debe ser botones')
  assert.equal(parseEnrollmentPayment(pago.buttons[0].id), 'CASH')
  assert.equal(parseEnrollmentPayment(pago.buttons[1].id), 'TRANSFER')
  assert.equal(isEnrollmentCancel(pago.buttons[2].id), true)

  const banco = buildEnrollmentStepInteractive({ step: 'BANCO', catalog: baseCatalog, branchId: 'b-centro' })
  assert.equal(banco?.type, 'button')
  if (banco?.type !== 'button') throw new Error('banco debe ser botones')
  assert.equal(matchEnrollmentBank(banco.buttons[0].id, 'Centro')?.name, 'Banco de Loja')
  assert.equal(matchEnrollmentBank(banco.buttons[1].id, 'Centro')?.name, 'Banco de Pichincha')
  assert.equal(isEnrollmentCancel(banco.buttons[2].id), true)

  // Pasos de datos libres no llevan botones; se sigue escribiendo normal.
  assert.equal(buildEnrollmentStepInteractive({ step: 'NOMBRES', catalog: baseCatalog }), null)
  assert.equal(buildEnrollmentStepInteractive({ step: 'CEDULA', catalog: baseCatalog }), null)
  assert.equal(buildEnrollmentStepInteractive({ step: 'CAPTURA', catalog: baseCatalog }), null)

  assert.equal(replyAsksForBranch('¿En cuál sede quieres consultar? Tenemos Centro, Sur y UTPL'), true)
  assert.equal(replyAsksForBranch('Hola, soy el asistente de Titanus Gym'), false)
  const quick = buildBranchQuickChoice(baseCatalog.branches)
  assert.equal(quick?.type, 'button')
  const quickList = buildBranchQuickChoice([...baseCatalog.branches, { name: 'Cuarta' }])
  assert.equal(quickList?.type, 'list')

  const cta = buildPrivacyNoticeCta('https://www.titanusfitness.com/privacidad?t=abc')
  assert.equal(cta.type, 'cta_url')
  if (cta.type === 'cta_url') {
    assert.equal(cta.url, 'https://www.titanusfitness.com/privacidad?t=abc')
    assert.ok(cta.displayText.length <= 20)
  }
  const reactivate = buildPrivacyReactivateCta('https://www.titanusfitness.com/privacidad?t=abc')
  assert.equal(reactivate.type, 'cta_url')
  if (reactivate.type === 'cta_url') {
    assert.equal(reactivate.displayText, 'Aceptar y conversar')
    assert.ok(reactivate.displayText.length <= 20)
    assert.match(reactivate.bodyText, /volver a conversar/i)
  }

  // Botón nativo de pago para transferencia: CTA URL al link fijo de Ahorita (Banco de Loja).
  assert.equal(
    ENROLLMENT_AHORITA_PAYMENT_URL,
    'https://ahorita.bancodeloja.fin.ec/pay?48CAC6543C3A4256A3C6DC79BBC7003CD36F0451'
  )
  const paymentCta = buildEnrollmentPaymentCta(buildEnrollmentBankDataMessage(getEnrollmentBanks('Centro')[0]))
  assert.equal(paymentCta.type, 'cta_url')
  if (paymentCta.type === 'cta_url') {
    assert.equal(paymentCta.url, ENROLLMENT_AHORITA_PAYMENT_URL)
    assert.ok(paymentCta.displayText.length <= 20)
    assert.ok(paymentCta.headerText && paymentCta.headerText.length <= 60)
    assert.match(paymentCta.bodyText, /Datos para transferir al Banco de Loja/)
    assert.match(paymentCta.bodyText, /captura o comprobante/)
  }
  const paymentCtaDefault = buildEnrollmentPaymentCta()
  assert.equal(paymentCtaDefault.type, 'cta_url')
  if (paymentCtaDefault.type === 'cta_url') {
    assert.equal(paymentCtaDefault.url, ENROLLMENT_AHORITA_PAYMENT_URL)
    assert.match(paymentCtaDefault.bodyText, /Ahorita/)
  }

  // El texto visible del mensaje nativo conserva la respuesta de la IA (dudas dentro del flujo).
  const withBody = withInteractiveBody(quick!, 'La mensualidad cuesta USD 30.00. ¿En qué sede?')
  assert.equal(withBody.type, 'button')
  if (withBody.type === 'button') {
    assert.match(withBody.bodyText, /La mensualidad cuesta USD 30\.00/)
    assert.equal(withBody.buttons.length, quick?.type === 'button' ? quick.buttons.length : 0)
  }
})

test('preinscripción: audio/mensaje con todos los datos, cédula con RUC y nombres basura', async () => {
  assert.equal(extractEcuadorianCedula('1103421531001'), '1103421531')
  assert.equal(extractEcuadorianCedula('1103421531 con RUC 001'), '1103421531')
  assert.equal(extractEcuadorianCedula('1103421531\nPero RUC 001'), '1103421531')
  assert.equal(extractEcuadorianCedula('123'), null)

  const identity = parseEnrollmentIdentityFromMessage(
    'Hola, me llamo César Augusto Reyes Jaramillo, cédula 1103421531 con RUC 001'
  )
  assert.equal(identity.nombres, 'César Augusto')
  assert.equal(identity.apellidos, 'Reyes Jaramillo')
  assert.equal(identity.cedula, '1103421531')
  assert.equal(parseFullEnrollmentName('el apellido Reyes Jaramillo'), null)
  assert.equal(normalizeEnrollmentPersonName('el apellido'), null)

  const drafts: Array<Record<string, any>> = [
    {
      tenantId: 'tenant-demo',
      instanceName: 'inst-demo',
      conversationKey: 'ck-audio',
      step: 'NOMBRES',
      branchId: 'b-centro',
      branchName: 'Centro',
      planId: 'p-centro-mensual',
      planName: 'Mensual',
      planPrice: '30.00',
      planDurationDays: 30,
      nombres: null,
      apellidos: null,
      cedula: null,
      paymentMethod: null,
    },
  ]
  const fakeDb = {
    chatbotEnrollmentDraft: {
      update: async ({ data }: any) => {
        drafts[0] = { ...drafts[0], ...data }
        return drafts[0]
      },
      deleteMany: async () => {
        drafts.splice(0, drafts.length)
        return { count: 1 }
      },
    },
    chatbotEnrollmentRequest: {
      create: async ({ data }: any) => ({ id: 'req-1', ...data }),
    },
  } as unknown as Parameters<typeof processEnrollmentMessage>[0]['db']

  const allData = await processEnrollmentMessage({
    db: fakeDb,
    tenantId: 'tenant-demo',
    instanceName: 'inst-demo',
    conversationKey: 'ck-audio',
    phone: '593900000000',
    draft: drafts[0] as any,
    message: 'Hola, me llamo César Augusto Reyes Jaramillo, cédula 1103421531 con RUC 001',
    catalog: baseCatalog,
  })
  assert.equal(allData.kind, 'continue')
  assert.match(allData.reply, /Efectivo en caja/)
  assert.equal(drafts[0].nombres, 'César Augusto')
  assert.equal(drafts[0].apellidos, 'Reyes Jaramillo')
  assert.equal(drafts[0].cedula, '1103421531')
  assert.equal(drafts[0].step, 'PAGO')

  drafts[0] = { ...drafts[0], step: 'CEDULA', cedula: null }
  const rucCombined = await processEnrollmentMessage({
    db: fakeDb,
    tenantId: 'tenant-demo',
    instanceName: 'inst-demo',
    conversationKey: 'ck-audio',
    phone: '593900000000',
    draft: drafts[0] as any,
    message: '1103421531\nPero RUC 001',
    catalog: baseCatalog,
  })
  assert.equal(rucCombined.kind, 'continue')
  assert.match(rucCombined.reply, /Efectivo en caja/)
  assert.equal(drafts[0].cedula, '1103421531')

  const catalogWithMap = buildOfficialCatalog(
    plans,
    [
      ...branches,
      {
        id: 'b-otra',
        name: 'Mapa',
        code: 'MAPA',
        isMain: false,
        isActive: true,
        address: 'Calle cualquiera',
        mapUrl: 'https://maps.app.goo.gl/ejemploOficial',
      },
    ],
    'USD'
  )
  assert.equal(
    catalogWithMap.branches.find((branch) => branch.id === 'b-otra')?.mapUrl,
    'https://maps.app.goo.gl/ejemploOficial'
  )
})

test('WhatsApp Flow de preinscripción: JSON con campos oficiales, pareja y marcador', () => {
  const flowJson = buildEnrollmentFlowJson(baseCatalog) as {
    version: string
    screens: Array<{
      id: string
      terminal?: boolean
      layout: { children: Array<Record<string, unknown>> }
    }>
  }
  assert.equal(flowJson.version, '6.0')
  assert.equal(flowJson.screens[0].id, ENROLLMENT_FLOW_SCREEN)
  assert.equal(flowJson.screens[0].terminal, true)
  const children = flowJson.screens[0].layout.children
  const names = children.map((child) => child.name).filter(Boolean)
  for (const required of ['sede', 'plan', 'nombres', 'apellidos', 'cedula', 'pago', 'banco']) {
    assert.ok(names.includes(required), `falta campo ${required}`)
  }
  const planField = children.find((child) => child.name === 'plan') as {
    'data-source': Array<{ id: string; title: string }>
  }
  assert.ok(planField['data-source'].some((option) => option.id === 'p-centro-mensual'))
  const footer = children.find((child) => child.type === 'Footer') as {
    'on-click-action': { name: string; payload: Record<string, string> }
  }
  assert.equal(footer['on-click-action'].name, 'complete')
  assert.equal(footer['on-click-action'].payload.cedula, '${form.cedula}')

  const coupleCatalog = buildOfficialCatalog(
    [
      ...plans,
      {
        id: 'p-pareja',
        name: 'Plan de pareja',
        price: '55',
        durationDays: 30,
        isActive: true,
        branchId: 'b-centro',
        cashbackAmount: '0',
      },
    ],
    branches,
    'USD'
  )
  const coupleJson = buildEnrollmentFlowJson(coupleCatalog) as {
    screens: Array<{ layout: { children: Array<Record<string, unknown>> } }>
  }
  const coupleChildren = coupleJson.screens[0].layout.children
  const partnerField = coupleChildren.find((child) => child.name === 'partner_nombres') as {
    visible?: string
  }
  assert.ok(partnerField?.visible?.includes("${form.plan} == 'p-pareja'"))

  const marker = encodeEnrollmentFlowMarker({ sede: 'b-centro', cedula: '1102030408' })
  assert.deepEqual(decodeEnrollmentFlowMarker(marker), { sede: 'b-centro', cedula: '1102030408' })
  assert.equal(decodeEnrollmentFlowMarker('texto normal'), null)
  assert.equal(decodeEnrollmentFlowMarker('__chatbot_enrollment_flow__:@@@'), null)
})

test('WhatsApp Flow de preinscripción: respuesta validada en servidor (efectivo, transferencia y pareja)', async () => {
  const drafts: Array<Record<string, any>> = []
  const requests: Array<Record<string, any>> = []
  const syncCalls: Array<Record<string, any>> = []
  const fakeDb = {
    chatbotEnrollmentDraft: {
      upsert: async ({ where, create, update }: any) => {
        const key = where.tenantId_conversationKey
        const index = drafts.findIndex(
          (item) => item.tenantId === key.tenantId && item.conversationKey === key.conversationKey
        )
        if (index >= 0) drafts[index] = { ...drafts[index], ...update }
        else drafts.push({ ...create })
        return drafts[index >= 0 ? index : drafts.length - 1]
      },
      update: async ({ where, data }: any) => {
        const key = where.tenantId_conversationKey
        const index = drafts.findIndex(
          (item) => item.tenantId === key.tenantId && item.conversationKey === key.conversationKey
        )
        if (index >= 0) drafts[index] = { ...drafts[index], ...data }
        return drafts[index]
      },
      deleteMany: async () => {
        drafts.splice(0, drafts.length)
        return { count: 1 }
      },
    },
    chatbotEnrollmentRequest: {
      create: async ({ data }: any) => {
        const id = `req-${requests.length + 1}`
        requests.push({ ...data, id })
        return { id }
      },
    },
  } as unknown as Parameters<typeof processEnrollmentFlowResponse>[0]['db']
  const baseInput = {
    db: fakeDb,
    tenantId: 'tenant-demo',
    instanceName: 'inst-demo',
    conversationKey: 'ck-flow',
    phone: '593900000000',
    catalog: baseCatalog,
    isCedulaTakenByOther: async () => false,
    syncCustomer: async (data: any) => {
      syncCalls.push(data)
      return { ok: true }
    },
  }
  const validData = {
    sede: 'b-centro',
    plan: 'p-centro-mensual',
    nombres: 'Juan Carlos',
    apellidos: 'Pérez Gómez',
    cedula: '1102030408',
    pago: 'CASH',
    banco: '',
  }

  const cash = await processEnrollmentFlowResponse({ ...baseInput, data: validData })
  assert.equal(cash.kind, 'registered')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].planName, 'Mensual')
  assert.equal(requests[0].paymentMethod, 'CASH')
  assert.equal(syncCalls[0].cedula, '1102030408')

  const transfer = await processEnrollmentFlowResponse({
    ...baseInput,
    data: { ...validData, pago: 'TRANSFER', banco: 'loja' },
  })
  assert.equal(transfer.kind, 'continue')
  if (transfer.kind === 'continue') assert.match(transfer.reply, /Banco de Loja/)
  assert.equal(drafts[0]?.step, 'CAPTURA')
  assert.equal(drafts[0]?.paymentMethod, 'TRANSFER')
  assert.equal(drafts[0]?.bankName, 'Banco de Loja')

  const badCedula = await processEnrollmentFlowResponse({
    ...baseInput,
    data: { ...validData, cedula: '123' },
  })
  assert.equal(badCedula.kind, 'invalid')
  if (badCedula.kind === 'invalid') assert.match(badCedula.reply, /cédula/)

  const coupleCatalog = buildOfficialCatalog(
    [
      ...plans,
      {
        id: 'p-pareja',
        name: 'Plan de pareja',
        price: '55',
        durationDays: 30,
        isActive: true,
        branchId: 'b-centro',
        cashbackAmount: '0',
      },
    ],
    branches,
    'USD'
  )
  const missingPartner = await processEnrollmentFlowResponse({
    ...baseInput,
    catalog: coupleCatalog,
    data: { ...validData, plan: 'p-pareja', pago: 'CASH' },
  })
  assert.equal(missingPartner.kind, 'invalid')
  if (missingPartner.kind === 'invalid') assert.match(missingPartner.reply, /segunda persona/)

  const coupleOk = await processEnrollmentFlowResponse({
    ...baseInput,
    catalog: coupleCatalog,
    data: {
      ...validData,
      plan: 'p-pareja',
      pago: 'CASH',
      partner_nombres: 'María Fernanda',
      partner_apellidos: 'López Torres',
      partner_cedula: '1105106866',
    },
  })
  assert.equal(coupleOk.kind, 'registered')
  assert.equal(requests[requests.length - 1].partnerCedula, '1105106866')
})

test('audio por Zernio: marcador con URL, descarga autenticada y transcripción Gemini', async () => {
  const marker = encodeAudioMarker({
    messageId: 'AUDIO-Z1',
    mimeType: 'audio/ogg; codecs=opus',
    mediaUrl: '/api/v1/whatsapp/media/123?accountId=acc',
  })
  assert.deepEqual(decodeAudioMarker(marker), {
    messageId: 'AUDIO-Z1',
    mimeType: 'audio/ogg; codecs=opus',
    mediaUrl: '/api/v1/whatsapp/media/123?accountId=acc',
  })

  const calls: Array<{ url: string; headers: Record<string, string> }> = []
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, headers: (init?.headers as Record<string, string>) ?? {} })
    if (url.includes('/whatsapp/media/')) {
      return new Response(new Uint8Array(Buffer.from('OGGDATA')), {
        status: 200,
        headers: { 'content-type': 'audio/ogg' },
      })
    }
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hola desde audio Zernio' }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }) as typeof fetch

  const result = await transcribeWhatsAppAudio(
    {
      tenantId: 't1',
      instanceName: 'gym_bot',
      messageId: 'AUDIO-Z1',
      mimeType: 'audio/ogg; codecs=opus',
      mediaUrl: '/api/v1/whatsapp/media/123?accountId=acc',
      remoteJid: 'zernio:593983776219:conv1',
    },
    fakeFetch,
    { ZERNIO_API_KEY: 'zk-test', GEMINI_API_KEY: 'gk-test' }
  )
  assert.deepEqual(result, { ok: true, text: 'Hola desde audio Zernio' })
  assert.equal(calls[0].url, 'https://zernio.com/api/v1/whatsapp/media/123?accountId=acc')
  assert.equal(calls[0].headers.Authorization, 'Bearer zk-test')
  assert.match(calls[1].url, /gemini-3\.5-flash-lite:generateContent$/)
  assert.equal(calls[1].headers['x-goog-api-key'], 'gk-test')

  // Si el webhook no trae URL, se busca el audio del mensaje en la conversación de Zernio.
  const lookupCalls: string[] = []
  const lookupFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    lookupCalls.push(url)
    if (url.includes('/inbox/conversations/conv2/messages')) {
      return new Response(
        JSON.stringify({
          messages: [
            {
              id: 'AUDIO-Z2',
              attachments: [{ type: 'audio', mimeType: 'audio/ogg', url: '/api/v1/whatsapp/media/999?accountId=acc' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    if (url.includes('/whatsapp/media/999')) {
      return new Response(new Uint8Array(Buffer.from('OGGDATA2')), {
        status: 200,
        headers: { 'content-type': 'audio/ogg' },
      })
    }
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Texto recuperado' }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }) as typeof fetch
  const recovered = await transcribeWhatsAppAudio(
    {
      tenantId: 't1',
      instanceName: 'gym_bot',
      messageId: 'AUDIO-Z2',
      mimeType: 'audio/ogg',
      remoteJid: 'zernio:593983776219:conv2',
    },
    lookupFetch,
    { ZERNIO_API_KEY: 'zk-test', ZERNIO_ACCOUNT_ID: 'acc', GEMINI_API_KEY: 'gk-test' }
  )
  assert.deepEqual(recovered, { ok: true, text: 'Texto recuperado' })
  assert.ok(lookupCalls.some((url) => url.includes('/inbox/conversations/conv2/messages?accountId=acc')))
})

test('formulario web de preinscripción: URL, token, precarga, CTA y payload', () => {
  assert.equal(
    resolveEnrollmentFormUrl({ CHATBOT_ENROLLMENT_FORM_URL: 'https://titanusfitness.com/preinscripcion' }),
    'https://titanusfitness.com/preinscripcion'
  )
  assert.equal(
    resolveEnrollmentFormUrl({ CHATBOT_ENROLLMENT_FORM_URL: 'http://example.com/preinscripcion' }),
    null
  )
  assert.equal(
    resolveEnrollmentFormUrl({ CHATBOT_PRIVACY_PORTAL_URL: 'https://titanusfitness.com/privacidad' }),
    'https://titanusfitness.com/preinscripcion'
  )
  assert.equal(
    resolveEnrollmentFormUrl({ CHATBOT_PRIVACY_PORTAL_URL: 'http://localhost:3001/privacidad' }),
    'http://localhost:3001/preinscripcion'
  )
  assert.equal(resolveEnrollmentFormUrl({}), null)

  const token = 'A'.repeat(43)
  assert.ok(ENROLLMENT_FORM_TOKEN_PATTERN.test(token))
  assert.equal(hashEnrollmentFormToken(token), hashEnrollmentFormToken(token))
  assert.notEqual(hashEnrollmentFormToken(token), token)
  const url = buildEnrollmentFormUrl('https://titanusfitness.com/preinscripcion', token)
  assert.equal(url, `https://titanusfitness.com/preinscripcion?t=${token}`)
  assert.match(buildEnrollmentFormText(url), /preinscripcion\?t=A/)

  const prefill = buildEnrollmentFormPrefill({
    branchId: 'b-centro',
    planId: 'p-mensual',
    nombres: 'Juan Carlos',
    apellidos: 'Pérez Gómez',
    cedula: '1102030408',
    partnerNombres: 'María Fernanda',
    partnerApellidos: 'López Torres',
    partnerCedula: '1105106866',
    paymentMethod: 'TRANSFER',
  })
  assert.deepEqual(prefill, {
    sede: 'b-centro',
    plan: 'p-mensual',
    nombres: 'Juan Carlos',
    apellidos: 'Pérez Gómez',
    cedula: '1102030408',
    partnerNombres: 'María Fernanda',
    partnerApellidos: 'López Torres',
    partnerCedula: '1105106866',
    pago: 'TRANSFER',
  })
  assert.equal(buildEnrollmentFormPrefill({ ...prefill0(), paymentMethod: null }).pago, '')
  assert.equal(buildEnrollmentFormPrefill({ ...prefill0(), paymentMethod: 'CASH' }).pago, 'CASH')

  const sanitized = sanitizeEnrollmentFormData({
    sede: ' b-centro ',
    plan: 'p-mensual',
    cedula: 1102030408,
    pago: 'CASH',
    extra: 'no debe pasar',
    nombres: 'x'.repeat(400),
  })
  assert.deepEqual(sanitized && Object.keys(sanitized).sort(), [
    'cedula',
    'nombres',
    'pago',
    'plan',
    'sede',
  ])
  assert.equal(sanitized?.sede, 'b-centro')
  assert.equal(sanitized?.cedula, '1102030408')
  assert.equal(sanitized?.nombres.length, 300)
  assert.equal(sanitizeEnrollmentFormData(null), null)
  assert.equal(sanitizeEnrollmentFormData([]), null)

  const cta = buildEnrollmentFormCta(url)
  assert.equal(cta.type, 'cta_url')
  assert.equal(cta.url, url)
  assert.ok(cta.displayText.length <= 20)
  assert.match(ENROLLMENT_FORM_BODY, /pre-inscripción/i)

  const fullSummary = buildEnrollmentHandoffSummary(
    {
      branchName: 'Centro',
      planName: 'Plan de pareja',
      planPrice: '55.00',
      nombres: 'Juan Carlos',
      apellidos: 'Pérez Gómez',
      cedula: '1102030408',
      partnerNombres: 'María Fernanda',
      partnerApellidos: 'López Torres',
      partnerCedula: '1105106866',
      paymentMethod: 'TRANSFER',
      bankName: 'Banco de Loja',
    },
    { captureReceived: true }
  )
  assert.match(fullSummary, /Juan Carlos Pérez Gómez — Cédula: 1102030408/)
  assert.match(fullSummary, /Persona 2: María Fernanda López Torres — Cédula: 1105106866/)
  assert.match(fullSummary, /Banco: Banco de Loja/)
  assert.match(fullSummary, /Sede: Centro/)
})

function prefill0() {
  return {
    branchId: null,
    planId: null,
    nombres: null,
    apellidos: null,
    cedula: null,
    partnerNombres: null,
    partnerApellidos: null,
    partnerCedula: null,
    paymentMethod: null,
  }
}
