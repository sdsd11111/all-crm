import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { registerOutgoingHumanMessage, routeIncomingMessageToChatbot } from '@/lib/chatbot/ingress'
import { encodeEnrollmentFlowMarker } from '@/lib/chatbot/enrollment-flow'
import { handleClubIncomingMessage } from '@/lib/club/whatsapp-flow'
import { getChatbotDb } from '@/lib/chatbot/db'
import { recordStaffNoticeReply } from '@/lib/chatbot/human-notify'
import { isNotifyRecipientPhone, validateChatbotSettings } from '@/lib/chatbot/settings'
import {
  buildSharedLocationText,
  buildZernioRemoteJid,
  extractZernioFlowResponse,
  extractZernioIncomingText,
  isZernioPhoneAllowed,
  normalizePhoneDigits,
  sendCarouselViaZernio,
  sendInteractiveViaZernio,
  sendMediaButtonsViaZernio,
  sendMediaViaZernio,
  sendTextViaZernio,
  verifyZernioWebhookSignature,
} from '@/lib/chatbot/zernio'

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

export async function POST(req: Request) {
  let rawBody = ''
  try {
    rawBody = await req.text()
  } catch {
    return NextResponse.json({ error: 'No se pudo leer el cuerpo de la petición' }, { status: 400 })
  }

  const webhookSecret = process.env.ZERNIO_WEBHOOK_SECRET?.trim()
  if (webhookSecret) {
    const signature = req.headers.get('x-zernio-signature')
    if (!verifyZernioWebhookSignature(rawBody, signature, webhookSecret)) {
      return NextResponse.json({ error: 'Firma X-Zernio-Signature inválida' }, { status: 401 })
    }
  }

  let body: UnknownRecord | null = null
  try {
    body = asRecord(JSON.parse(rawBody))
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
  }

  if (!body) {
    return NextResponse.json({ status: 'ignored_empty' })
  }

  const event = firstString(body.event, body.type) ?? ''
  if (event !== 'message.received' && event !== 'message.sent') {
    return NextResponse.json({ status: 'ignored_event', event })
  }

  const dataObj = asRecord(body.data)
  const msg = asRecord(body.message) ?? asRecord(dataObj?.message) ?? dataObj ?? body
  const accountObj = asRecord(body.account) ?? asRecord(dataObj?.account)
  const conversationObj = asRecord(body.conversation) ?? asRecord(dataObj?.conversation)
  const incomingAccountId = firstString(
    body.accountId,
    accountObj?.id,
    accountObj?._id,
    accountObj?.accountId,
    msg.accountId,
    conversationObj?.accountId
  )
  const expectedAccountId = process.env.ZERNIO_ACCOUNT_ID?.trim()
  if (expectedAccountId && incomingAccountId && incomingAccountId !== expectedAccountId) {
    return NextResponse.json({ status: 'ignored_account' })
  }

  const tenantSlug = (process.env.ZERNIO_TENANT_SLUG || 'titanus-gym').trim()
  const tenant = await prisma.tenant.findUnique({
    where: { slug: tenantSlug },
    select: {
      id: true,
      slug: true,
      name: true,
      evolutionInstanceName: true,
      isActive: true,
      referralCommPct: true,
      storeReferralCommPct: true,
      googleReviewUrl: true,
    },
  })
  if (!tenant || !tenant.isActive) {
    return NextResponse.json({ error: 'Tenant de Zernio no configurado o inactivo' }, { status: 400 })
  }

  const instanceName = tenant.evolutionInstanceName || 'gym_bot'
  const conversationId = firstString(
    msg.conversationId,
    body.conversationId,
    conversationObj?.id,
    conversationObj?._id
  )
  const fromObj = asRecord(msg.from) ?? asRecord(msg.sender)
  const toObj = asRecord(msg.to) ?? asRecord(msg.recipient)
  const contactObj = asRecord(body.contact)

  const isOutbound =
    event === 'message.sent' || msg.isFromMe === true || msg.direction === 'outbound'

  const rawPhone = isOutbound
    ? firstString(
        toObj?.phoneNumber,
        toObj?.phone,
        toObj?.identifier,
        conversationObj?.participantUsername,
        conversationObj?.participantPhone,
        conversationObj?.platformConversationId,
        conversationObj?.participantId,
        contactObj?.phoneNumber,
        contactObj?.phone,
        msg.phone,
        fromObj?.phoneNumber,
        fromObj?.phone
      )
    : firstString(
        fromObj?.phoneNumber,
        fromObj?.phone,
        fromObj?.identifier,
        conversationObj?.participantUsername,
        conversationObj?.participantPhone,
        conversationObj?.platformConversationId,
        conversationObj?.participantId,
        contactObj?.phoneNumber,
        contactObj?.phone,
        msg.phone,
        fromObj?.id
      )

  const phone = rawPhone ? normalizePhoneDigits(rawPhone) : ''
  if (!conversationId || !phone) {
    return NextResponse.json({ status: 'ignored_missing_target' })
  }

  // Si un número de recepción responde a un aviso interno pendiente, se registra la respuesta
  // y cuánto tardó; ese mensaje no pasa al bot ni al flujo Club.
  if (!isOutbound && phone) {
    try {
      const settingsRow = await getChatbotDb().chatbotSettings.findUnique({
        where: { tenantId: tenant.id },
      })
      if (settingsRow) {
        const parsedSettings = validateChatbotSettings({
          branches: settingsRow.branches,
          humanNotifyPhones: settingsRow.humanNotifyPhones ?? undefined,
        })
        if (parsedSettings.ok && isNotifyRecipientPhone(parsedSettings.value, phone)) {
          const replyResult = await recordStaffNoticeReply({ tenantId: tenant.id, phone })
          if (replyResult.recorded) {
            return NextResponse.json({ status: 'staff_reply_recorded' })
          }
        }
      }
    } catch (error) {
      console.error('[ZernioWebhook] Error registrando respuesta de recepción:', error)
    }
  }

  if (!isZernioPhoneAllowed(phone)) {
    return NextResponse.json({ status: 'ignored_phone_not_allowed' })
  }

  const remoteJid = buildZernioRemoteJid(phone, conversationId)
  const messageId = firstString(msg.id, msg._id, req.headers.get('x-zernio-event-id'))
  const metadataObj = asRecord(body.metadata) ?? asRecord(dataObj?.metadata)
  const msgSource = firstString(msg.source)
  const sentVia = firstString(msg.sentVia)

  if (isOutbound) {
    // Los mensajes enviados por nuestra propia API (cloud_api / api) no son intervención humana.
    const isApiEcho = msgSource === 'cloud_api' || sentVia === 'api'
    if (!isApiEcho) {
      try {
        await registerOutgoingHumanMessage({ instanceName, remoteJid, messageId })
      } catch (error) {
        console.error('[ZernioWebhook] Error registrando control humano:', error)
      }
    }
    return NextResponse.json({ status: isApiEcho ? 'ignored_api_echo' : 'ignored_from_me' })
  }

  const flowResponse = extractZernioFlowResponse(msg, metadataObj)
  const sharedLocationText = buildSharedLocationText(
    metadataObj?.location ?? msg.location ?? dataObj?.location
  )
  const text = flowResponse
    ? encodeEnrollmentFlowMarker(flowResponse)
    : sharedLocationText ?? extractZernioIncomingText(msg, metadataObj)
  const senderName = firstString(fromObj?.name, contactObj?.name, msg.senderName)
  const attachments = Array.isArray(msg.attachments) ? msg.attachments : []
  const attachmentRecords = attachments.map((item) => asRecord(item))
  const attachmentMime = attachmentRecords
    .map((item) => firstString(item?.mimeType, item?.mimetype, item?.type))
    .find(Boolean)
  const audioAttachment = attachmentRecords.find((item) => {
    const type = firstString(item?.type, item?.mimeType, item?.mimetype)?.toLowerCase() ?? ''
    return type.includes('audio')
  })
  const audioMediaUrl =
    firstString(
      audioAttachment?.url,
      audioAttachment?.mediaUrl,
      audioAttachment?.attachmentUrl,
      msg.attachmentUrl,
      msg.mediaUrl
    ) ?? null
  const msgType = firstString(msg.type, msg.mediaType)
  const isAudio = Boolean(
    msgType?.toLowerCase().includes('audio') || attachmentMime?.toLowerCase().includes('audio')
  )
  const hasMedia = Boolean(
    attachments.length > 0 ||
      firstString(msg.attachmentUrl, msg.mediaUrl) ||
      (msgType && msgType !== 'text' && msgType !== 'interactive')
  )

  try {
    const routing = await routeIncomingMessageToChatbot({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      instanceName,
      phone,
      remoteJid,
      messageId,
      text,
      hasMedia,
      isAudio,
      audioMimeType: isAudio ? attachmentMime ?? 'audio/ogg' : null,
      audioMediaUrl: isAudio ? audioMediaUrl : null,
      senderName,
    })
    if (routing.stop) {
      return NextResponse.json({
        status: routing.status || 'chatbot_handled',
      })
    }

    const clubResult = await handleClubIncomingMessage({
      tenant,
      phone,
      rawText: text,
      isTestPhone: true,
      messenger: {
        sendText: async (replyText) => {
          const sent = await sendTextViaZernio({ conversationId, text: replyText })
          if (!sent.ok) {
            console.error('[ZernioWebhook] Error enviando texto:', sent.error)
          }
        },
        sendMedia: async (mediaUrl, caption) => {
          const sent = await sendMediaViaZernio({
            conversationId,
            attachmentUrl: mediaUrl,
            caption,
          })
          if (!sent.ok) {
            console.error('[ZernioWebhook] Error enviando media:', sent.error)
          }
        },
        sendInteractive: async (interactive, fallbackText) => {
          const sent = await sendInteractiveViaZernio({
            conversationId,
            interactive,
            fallbackText,
          })
          if (!sent.ok) {
            console.error('[ZernioWebhook] Error enviando interactivo:', sent.error)
          }
        },
        sendCarousel: async (carousel) => {
          const sent = await sendCarouselViaZernio({
            conversationId,
            ...carousel,
          })
          if (!sent.ok) {
            console.error('[ZernioWebhook] Error enviando carrusel:', sent.error)
          }
        },
        sendMediaButtons: async (card) => {
          const sent = await sendMediaButtonsViaZernio({
            conversationId,
            ...card,
          })
          if (!sent.ok) {
            console.error('[ZernioWebhook] Error enviando tarjeta con foto:', sent.error)
          }
        },
      },
    })

    return NextResponse.json({
      status: clubResult.status,
      ...(clubResult.payload ?? {}),
    })
  } catch (error) {
    console.error('[ZernioWebhook] Error procesando mensaje:', error)
    return NextResponse.json({ error: 'Error procesando webhook de Zernio' }, { status: 500 })
  }
}
