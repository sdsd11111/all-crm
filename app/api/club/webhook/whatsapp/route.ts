import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { sendWhatsAppMessage, sendWhatsAppMedia } from '@/lib/evolution'
import { registerOutgoingHumanMessage, routeIncomingMessageToChatbot } from '@/lib/chatbot/ingress'
import { handleClubIncomingMessage } from '@/lib/club/whatsapp-flow'

export async function POST(req: Request) {
  try {
    const body = await req.json()
    const { event, data } = body

    if (event !== 'messages.upsert' && event !== 'MESSAGES_UPSERT') {
      return NextResponse.json({ status: 'ignored' })
    }

    const message = data?.message || data?.key ? data : null
    if (!message) {
      return NextResponse.json({ status: 'ignored' })
    }

    const remoteJid = message.key?.remoteJid || ''
    if (remoteJid.includes('@g.us')) {
      return NextResponse.json({ status: 'ignored_group' })
    }

    // 1. Identificar Tenant por la instancia de Evolution API
    const instanceName =
      body.instance ||
      body.instanceName ||
      data?.instance ||
      data?.instanceName ||
      null

    // Si escribe una persona desde el WhatsApp del gimnasio, el bot le cede el control 1 hora.
    if (message.key?.fromMe) {
      try {
        const messageId =
          typeof message.key?.id === 'string' && message.key.id.trim() ? message.key.id.trim() : null
        await registerOutgoingHumanMessage({ instanceName, remoteJid, messageId })
      } catch (error) {
        console.error('No se pudo registrar toma de control humana:', error)
      }
      return NextResponse.json({ status: 'ignored_from_me' })
    }

    const phone = remoteJid.replace('@s.whatsapp.net', '').replace(/[^0-9]/g, '')
    // Número de pruebas / desarrollo sin restricciones de antispam o cooldown
    const isTestPhone = phone.endsWith('983776219') || phone === '593983776219'
    const rawText = (
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      ''
    ).trim()

    let tenant = null
    if (instanceName) {
      tenant = await prisma.tenant.findFirst({
        where: { evolutionInstanceName: instanceName },
      })
    }

    // Fallback retrocompatible para Titanus Gym
    if (!tenant) {
      tenant = await prisma.tenant.findUnique({
        where: { slug: 'titanus-gym' },
      })
    }

    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no configurado' }, { status: 400 })
    }

    const evoInstance = tenant.evolutionInstanceName || 'gym_bot'

    // Punto de decisión del chatbot ANTES de crear cliente o billetera.
    // Si el módulo no está activado para esta empresa/instancia, continúa Club sin cambios.
    const chatbotMessageId =
      typeof message.key?.id === 'string' && message.key.id.trim() ? message.key.id.trim() : null
    const senderName =
      typeof data?.pushName === 'string'
        ? data.pushName
        : typeof message.pushName === 'string'
          ? message.pushName
          : null
    const audioNode = message.message?.audio || message.message?.audioMessage
    const isAudio = Boolean(audioNode)
    const audioMimeType = typeof audioNode?.mimetype === 'string' ? audioNode.mimetype : null
    const hasMedia = Boolean(
      audioNode ||
        message.message?.image ||
        message.message?.video ||
        message.message?.document ||
        message.message?.sticker ||
        message.message?.ptv ||
        message.message?.location ||
        message.message?.contacts
    )

    try {
      const chatbotRouting = await routeIncomingMessageToChatbot({
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        instanceName,
        phone,
        remoteJid,
        messageId: chatbotMessageId,
        text: rawText,
        hasMedia,
        isAudio,
        audioMimeType,
        senderName,
      })
      if (chatbotRouting.stop) {
        return NextResponse.json({ status: chatbotRouting.status || 'chatbot_handled' })
      }
    } catch (error) {
      console.error('Error en enrutamiento de chatbot; continúa Club:', error)
    }

    const clubResult = await handleClubIncomingMessage({
      tenant,
      phone,
      rawText,
      isTestPhone,
      messenger: {
        sendText: async (text) => {
          await sendWhatsAppMessage(phone, text, evoInstance)
        },
        sendMedia: async (mediaUrl, caption) => {
          await sendWhatsAppMedia(phone, mediaUrl, caption, evoInstance)
        },
      },
    })

    return NextResponse.json({
      status: clubResult.status,
      ...(clubResult.payload ?? {}),
    })
  } catch (error: unknown) {
    console.error('Error en Webhook Club WhatsApp:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error interno' },
      { status: 500 }
    )
  }
}
