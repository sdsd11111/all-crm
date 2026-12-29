import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  buildZernioInteractiveObject,
  buildZernioRemoteJid,
  extractPhoneFromRemoteJid,
  isZernioPhoneAllowed,
  normalizeZernioInteractiveInput,
  parseZernioRemoteJid,
  sendInteractiveViaZernio,
  sendTextViaZernio,
  verifyZernioWebhookSignature,
} from '@/lib/chatbot/zernio'

test('zernio remoteJid: codifica, decodifica y extrae teléfono sin alterar Evolution', () => {
  const remoteJid = buildZernioRemoteJid('+593 98-377-6219', 'conv_abc123:xyz')
  assert.equal(remoteJid, 'zernio:593983776219:conv_abc123:xyz')

  assert.deepEqual(parseZernioRemoteJid(remoteJid), {
    phone: '593983776219',
    conversationId: 'conv_abc123:xyz',
  })
  assert.equal(extractPhoneFromRemoteJid(remoteJid), '593983776219')
  assert.equal(parseZernioRemoteJid('593983776219@s.whatsapp.net'), null)
  assert.equal(extractPhoneFromRemoteJid('593983776219@s.whatsapp.net'), '593983776219')
})

test('zernio webhook signature: valida HMAC-SHA256 en hex y base64', () => {
  const secret = 'CVYYqEGU59qTnoFKmKGn1STWq7FYQBDIhcMQFw=='
  const payload = JSON.stringify({ event: 'message.received', text: 'hola' })
  const hex = createHmac('sha256', secret).update(payload, 'utf8').digest('hex')
  const base64 = createHmac('sha256', secret).update(payload, 'utf8').digest('base64')

  assert.equal(verifyZernioWebhookSignature(payload, hex, secret), true)
  assert.equal(verifyZernioWebhookSignature(payload, `sha256=${hex}`, secret), true)
  assert.equal(verifyZernioWebhookSignature(payload, base64, secret), true)
  assert.equal(verifyZernioWebhookSignature(payload, 'firma-invalida', secret), false)
  assert.equal(verifyZernioWebhookSignature(payload, null, secret), false)
})

test('zernio sendTextViaZernio: valida credenciales y envía al endpoint v1/inbox', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; init?: RequestInit }> = []
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    return new Response(JSON.stringify({ message: { id: 'zmsg_123' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const missing = await sendTextViaZernio({
      conversationId: 'conv_1',
      text: 'Hola',
      apiKey: '',
      accountId: '',
    })
    assert.equal(missing.ok, false)

    const ok = await sendTextViaZernio({
      conversationId: 'conv_1',
      text: 'Hola Titanus',
      apiKey: 'sk_test',
      accountId: 'acc_1',
    })
    assert.deepEqual(ok, { ok: true, messageId: 'zmsg_123' })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://zernio.com/api/v1/inbox/conversations/conv_1/messages')
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
      accountId: 'acc_1',
      message: 'Hola Titanus',
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('zernio allowlist: por defecto solo responde a +593 98 377 6219', () => {
  assert.equal(isZernioPhoneAllowed('+593 98 377 6219', undefined), true)
  assert.equal(isZernioPhoneAllowed('593983776219', ''), true)
  assert.equal(isZernioPhoneAllowed('593991112233', undefined), false)
  assert.equal(isZernioPhoneAllowed('593991112233', '*'), true)
  assert.equal(isZernioPhoneAllowed('593991112233', '593983776219,593991112233'), true)
})

test('zernio interactive: normaliza club_choice y construye botones/listas respetando límites de Meta', () => {
  assert.equal(normalizeZernioInteractiveInput('club_choice:3'), '3')
  assert.equal(normalizeZernioInteractiveInput('MEM-SUR-123'), 'MEM-SUR-123')

  const buttons = buildZernioInteractiveObject({
    type: 'button',
    headerText: 'Selecciona tu sede',
    bodyText: '¿En qué sede te encuentras?',
    buttons: [
      { id: 'club_choice:1', title: 'Sede Centro Principal Ultramax' },
      { id: 'club_choice:2', title: 'Sede Sur' },
    ],
  }) as { action: { buttons: Array<{ reply: { title: string } }> } }
  assert.equal(buttons.action.buttons[0].reply.title.length <= 20, true)

  const list = buildZernioInteractiveObject({
    type: 'list',
    bodyText: 'Elige tu plan',
    buttonLabel: 'Ver planes disponibles ahora',
    sectionTitle: 'Planes',
    rows: [
      {
        id: 'club_choice:1',
        title: 'Plan Mensualidad Full Access Plus',
        description: '$35.00 USD · +$3.50 Cashback',
      },
    ],
  }) as { action: { button: string; sections: Array<{ rows: Array<{ title: string }> }> } }
  assert.equal(list.action.button.length <= 20, true)
  assert.equal(list.action.sections[0].rows[0].title.length <= 24, true)
})

test('zernio sendInteractiveViaZernio: envía interactivo y hace fallback a texto si Meta/Zernio responde 400', async () => {
  const originalFetch = globalThis.fetch
  const bodies: Array<Record<string, unknown>> = []
  let callCount = 0
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    callCount += 1
    bodies.push(JSON.parse(String(init?.body)))
    if (callCount === 1) {
      return new Response(JSON.stringify({ error: 'bad request' }), { status: 400 })
    }
    return new Response(JSON.stringify({ message: { id: 'zmsg_fallback' } }), { status: 200 })
  }) as typeof fetch

  try {
    const res = await sendInteractiveViaZernio({
      conversationId: 'conv_1',
      apiKey: 'sk_test',
      accountId: 'acc_1',
      fallbackText: 'Fallback texto',
      interactive: {
        type: 'button',
        bodyText: 'Elige sede',
        buttons: [{ id: 'club_choice:1', title: 'Sede Sur' }],
      },
    })
    assert.deepEqual(res, { ok: true, messageId: 'zmsg_fallback' })
    assert.equal(bodies.length, 2)
    assert.ok(bodies[0].interactive)
    assert.equal(bodies[1].interactive, undefined)
    assert.equal(bodies[1].message, 'Fallback texto')
  } finally {
    globalThis.fetch = originalFetch
  }
})
