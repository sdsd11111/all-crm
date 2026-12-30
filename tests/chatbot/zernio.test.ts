import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  buildSharedLocationText,
  buildZernioCarouselObject,
  buildZernioInteractiveObject,
  extractZernioFlowResponse,
  extractZernioIncomingText,
  buildZernioRemoteJid,
  clearZernioConversationCache,
  extractPhoneFromRemoteJid,
  findZernioConversationIdByPhone,
  isZernioPhoneAllowed,
  normalizeZernioInteractiveInput,
  parseZernioRemoteJid,
  sendInteractiveViaZernio,
  sendTextToPhoneViaZernio,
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

test('zernio ubicación compartida: metadata.location se convierte en enlace de Google Maps', () => {
  assert.equal(
    buildSharedLocationText({ latitude: -4.0007763, longitude: -79.1989731 }),
    'Mi ubicación compartida: https://www.google.com/maps/search/?api=1&query=-4.0007763,-79.1989731'
  )
  assert.equal(buildSharedLocationText({ lat: -3.99, lng: -79.2 }), 'Mi ubicación compartida: https://www.google.com/maps/search/?api=1&query=-3.99,-79.2')
  assert.equal(buildSharedLocationText({ latitude: 'abc', longitude: -79.2 }), null)
  assert.equal(buildSharedLocationText({ latitude: 120, longitude: -79.2 }), null)
  assert.equal(buildSharedLocationText(null), null)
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

test('zernio mensajes entrantes: texto normal, lista por id y botón por título si el id es índice', () => {
  assert.equal(extractZernioIncomingText({ text: 'Hola' }, null), 'Hola')
  assert.equal(
    extractZernioIncomingText(
      { message: 'Ver planes' },
      { interactiveId: 'Quiero ver los planes y precios', interactiveType: 'list_reply' }
    ),
    'Quiero ver los planes y precios'
  )
  // Zernio devuelve interactiveId "0" (índice) en quick-reply buttons; vale el título visible.
  assert.equal(
    extractZernioIncomingText(
      { message: 'Sede Centro' },
      { interactiveId: '0', interactiveType: 'button_reply' }
    ),
    'Sede Centro'
  )
  assert.equal(
    extractZernioIncomingText(
      { message: 'Sede Centro' },
      { interactiveId: '0', interactiveType: 'button_reply' }
    ),
    'Sede Centro'
  )
  assert.equal(
    extractZernioIncomingText(
      { buttonReply: { id: 'club_choice:2', title: 'Sede Sur' } },
      { interactiveId: 'club_choice:2', interactiveType: 'button_reply' }
    ),
    '2'
  )
})

test('zernio respuesta de Flow (nfm_reply): extrae flowResponseData o response_json', () => {
  assert.deepEqual(
    extractZernioFlowResponse({}, { flowResponseData: { sede: 'b-centro', nombres: 'Ana María' } }),
    { sede: 'b-centro', nombres: 'Ana María' }
  )
  assert.deepEqual(
    extractZernioFlowResponse(
      { interactive: { nfm_reply: { response_json: JSON.stringify({ sede: 'b-sur' }) } } },
      null
    ),
    { sede: 'b-sur' }
  )
  assert.deepEqual(
    extractZernioFlowResponse(
      {},
      { flowResponseJson: JSON.stringify({ data: { sede: 'b-jag', pago: 'CASH' } }) }
    ),
    { sede: 'b-jag', pago: 'CASH' }
  )
  assert.equal(extractZernioFlowResponse({ text: 'hola' }, null), null)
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
    assert.ok(Array.isArray(bodies[0].buttons))
    assert.equal(bodies[0].interactive, undefined)
    assert.equal(bodies[1].buttons, undefined)
    assert.equal(bodies[1].message, 'Fallback texto')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('zernio sendTextToPhoneViaZernio: busca conversationId por teléfono y envía mensaje', async () => {
  clearZernioConversationCache()
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string }> = []
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = String(url)
    const method = init?.method || 'GET'
    calls.push({ url: urlStr, method })
    if (method === 'GET') {
      return new Response(
        JSON.stringify({
          data: [
            { id: 'conv_other', participantId: '593991112233', participantUsername: '+593991112233' },
            { id: 'conv_target', participantId: '593983776219', participantUsername: '+593983776219' },
          ],
          pagination: { hasMore: false },
        }),
        { status: 200 }
      )
    }
    return new Response(JSON.stringify({ message: { id: 'zmsg_dash_1' } }), { status: 200 })
  }) as typeof fetch

  try {
    const blocked = await sendTextToPhoneViaZernio({
      phone: '593991112233',
      text: 'No debería enviarse',
      apiKey: 'sk_test',
      accountId: 'acc_1',
    })
    assert.equal(blocked.ok, false)
    assert.equal(calls.length, 0)

    const convId = await findZernioConversationIdByPhone('593983776219', {
      apiKey: 'sk_test',
      accountId: 'acc_1',
    })
    assert.equal(convId, 'conv_target')

    const sent = await sendTextToPhoneViaZernio({
      phone: '+593 98 377 6219',
      text: 'Pago aprobado, +$1.35 de cashback',
      apiKey: 'sk_test',
      accountId: 'acc_1',
    })
    assert.deepEqual(sent, { ok: true, messageId: 'zmsg_dash_1' })
    assert.equal(calls.length, 2)
    assert.equal(calls[1].url, 'https://zernio.com/api/v1/inbox/conversations/conv_target/messages')
  } finally {
    clearZernioConversationCache()
    globalThis.fetch = originalFetch
  }
})

test('zernio carousel: construye tarjetas con type button y quick_reply para WhatsApp', () => {
  const carousel = buildZernioCarouselObject({
    bodyText: 'Desliza para elegir',
    cards: [
      {
        imageUrl: 'https://app.titanusfitness.com/api/media/a.jpg',
        bodyText: 'Carlos Rivas · Entrenador',
        buttonId: 'club_choice:1',
        buttonTitle: 'Calificar ⭐',
      },
      {
        imageUrl: 'https://app.titanusfitness.com/api/media/b.jpg',
        bodyText: 'Dennis Espinoza · Entrenador',
        buttonId: 'club_choice:2',
        buttonTitle: 'Calificar ⭐',
      },
    ],
  }) as {
    type: string
    action: {
      cards: Array<{
        card_index: number
        type: string
        action: { buttons: Array<{ type: string; quick_reply: { id: string; title: string } }> }
      }>
    }
  }

  assert.equal(carousel.type, 'carousel')
  assert.equal(carousel.action.cards.length, 2)
  assert.equal(carousel.action.cards[0].type, 'button')
  assert.equal(carousel.action.cards[0].action.buttons[0].type, 'quick_reply')
  assert.equal(carousel.action.cards[1].card_index, 1)
  assert.equal(carousel.action.cards[1].action.buttons[0].quick_reply.id, 'club_choice:2')
})
