import test from 'node:test'
import assert from 'node:assert/strict'
import { CHATBOT_POLICY } from '../../lib/chatbot/config'
import { buildOfficialCatalog, planAppliesToBranch, formatOfficialPrice } from '../../lib/chatbot/catalog'
import {
  DEFAULT_CHATBOT_SETTINGS,
  parseChatbotSettingsUpdate,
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
import { validateBotReply } from '../../lib/chatbot/guardrails'
import { buildConversationKey } from '../../lib/chatbot/ingress'
import { buildSystemPrompt, generateBotReply, parseAiResponse } from '../../lib/chatbot/ai'

const branches = [
  { id: 'b-centro', name: 'Centro', code: 'CENTRO', isMain: true, isActive: true },
  { id: 'b-sur', name: 'Sur', code: 'SUR', isMain: false, isActive: true },
  { id: 'b-jag', name: 'Jaguares', code: 'JAGUARES', isMain: false, isActive: true },
  { id: 'b-off', name: 'Inactiva', code: 'OFF', isMain: false, isActive: false },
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
    },
    {
      branchId: 'b-sur',
      hours: hours.map((h) => (h ? '07:00-20:00' : '')),
      exceptions: [],
      promotions: [],
    },
    {
      branchId: 'b-jag',
      hours: hours.map(() => ''),
      exceptions: [],
      promotions: [],
    },
  ],
}

test('política fija de memoria: 720 horas', () => {
  assert.equal(CHATBOT_POLICY.memoryHours, 720)
  assert.equal(CHATBOT_POLICY.memoryMs, 720 * 60 * 60 * 1000)
  assert.equal(CHATBOT_POLICY.textDebounceMs, 2500)
  assert.equal(CHATBOT_POLICY.mediaDebounceMs, 4000)
  assert.equal(CHATBOT_POLICY.maxBatchWaitMs, 8000)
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

  const update = parseChatbotSettingsUpdate({ version: 0, ...settings }, ['b-centro', 'b-sur', 'b-jag'])
  assert.equal(update.ok, true)
  if (update.ok) {
    assert.equal(update.value.expectedVersion, 0)
    assert.equal(update.value.settings.branches.length, 3)
  }

  const updateWithPrice = parseChatbotSettingsUpdate({ version: 0, ...settings, planPrice: 30 } as unknown, ['b-centro', 'b-sur', 'b-jag'])
  assert.equal(updateWithPrice.ok, false)

  assert.deepEqual(DEFAULT_CHATBOT_SETTINGS.branches, [])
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
    settings: { branches: [] },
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

  // Privacidad y atención humana.
  assert.equal(classify('Retiren mi foto de los anuncios'), 'privacy')
  assert.equal(classify('Quiero hablar con una persona'), 'human')
  assert.equal(classify('Hola', { controlledByHuman: true }), 'human')
  assert.equal(classify('Retiren mi foto de los anuncios', { controlledByHuman: true }), 'privacy')
  assert.equal(classify('Retiren mi foto de los anuncios', { privacyHold: true }), 'privacy')

  // Multimedia fuera del piloto de texto.
  assert.equal(classify('', {}, true), 'media')
  assert.equal(classify('Retiren mi foto', {}, true), 'privacy')

  // Reinicio explícito y variantes de privacidad.
  assert.equal(isResetCommand('reiniciar'), true)
  assert.equal(isResetCommand('Quiero empezar de nuevo'), true)
  assert.equal(classify('reiniciar', { controlledByHuman: true }), 'bot')
  assert.equal(classify('borren mis datos personales'), 'privacy')
})

test('guardrails del servidor: bloquea precios y enlaces inventados por la IA', () => {
  const catalog = buildOfficialCatalog(plans, branches, 'USD')
  const context = {
    tenantName: 'Gimnasio Demo',
    customerName: null,
    customerBranchName: null,
    catalog,
    settings,
    history: [],
    message: '¿Cuánto cuesta el plan mensual?',
  }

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
  assert.match(inventedPrice.reply, /No puedo confirmar esa información/)

  const inventedLink = validateBotReply({ reply: 'Paga aquí: https://pago-falso.example', handoff: false }, context)
  assert.equal(inventedLink.handoff, true)
  assert.doesNotMatch(inventedLink.reply, /pago-falso/)

  const tooLong = validateBotReply({ reply: 'x'.repeat(4001), handoff: false }, context)
  assert.equal(tooLong.handoff, true)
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

test('IA de texto: prompt con datos oficiales, sin saldos, y parseo estricto', async () => {
  const catalog = buildOfficialCatalog(plans, branches, 'USD')
  const prompt = buildSystemPrompt({
    tenantName: 'Gimnasio Demo',
    customerName: 'Ana',
    customerBranchName: 'Matriz',
    catalog,
    settings,
    history: [],
    message: '¿Cuánto cuesta el plan mensual en Centro?',
  })
  assert.match(prompt, /Nunca inventes precios/)
  assert.match(prompt, /No tienes acceso a saldos/)
  assert.match(prompt, /"price":"30\.00"/)
  assert.match(prompt, /"name":"Centro"/)
  assert.match(prompt, /"hours"/)
  assert.match(prompt, /"promotions"/)

  assert.deepEqual(parseAiResponse('{"reply":"Hola","handoff":false}'), { reply: 'Hola', handoff: false })
  assert.deepEqual(parseAiResponse('{"reply":"Te derivo","handoff":true}'), { reply: 'Te derivo', handoff: true })
  assert.throws(() => parseAiResponse('no es json'))
  assert.throws(() => parseAiResponse('{"reply":""}'))

  const savedEnv = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    CHATBOT_AI_PROVIDER: process.env.CHATBOT_AI_PROVIDER,
  }
  const restoreEnv = () => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  delete process.env.OPENAI_API_KEY
  delete process.env.GROQ_API_KEY
  delete process.env.CHATBOT_AI_PROVIDER
  try {
    const fallback = await generateBotReply({
      tenantName: 'Gimnasio Demo',
      customerName: null,
      customerBranchName: null,
      catalog,
      settings,
      history: [],
      message: 'hola',
    })
    assert.equal(fallback.handoff, true)
    assert.match(fallback.reply, /recepción/)
  } finally {
    restoreEnv()
  }

  // Proveedor temporal Groq (endpoint compatible con OpenAI).
  process.env.CHATBOT_AI_PROVIDER = 'groq'
  process.env.GROQ_API_KEY = 'test-groq-key'
  try {
    let requestedUrl = ''
    const fakeFetch = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input)
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"reply":"USD 30.00 en Centro","handoff":false}' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch
    const result = await generateBotReply({
      tenantName: 'Gimnasio Demo',
      customerName: null,
      customerBranchName: null,
      catalog,
      settings,
      history: [],
      message: 'precio mensual en Centro',
    }, fakeFetch)
    assert.match(requestedUrl, /^https:\/\/api\.groq\.com\/openai\/v1\/chat\/completions$/)
    assert.equal(result.reply, 'USD 30.00 en Centro')
    assert.equal(result.handoff, false)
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
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"reply":"Hola","handoff":false}' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch
    const result = await generateBotReply({
      tenantName: 'Gimnasio Demo',
      customerName: null,
      customerBranchName: null,
      catalog,
      settings,
      history: [],
      message: 'hola',
    }, fakeFetch)
    assert.match(requestedUrl, /^https:\/\/api\.openai\.com\/v1\/chat\/completions$/)
    assert.equal(result.reply, 'Hola')
  } finally {
    restoreEnv()
  }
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
