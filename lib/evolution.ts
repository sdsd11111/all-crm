import axios from 'axios'
import { prisma } from '@/lib/prisma'
import {
  sendInteractiveToPhoneViaZernio,
  sendMediaToPhoneViaZernio,
  sendTextToPhoneViaZernio,
  type ZernioInteractivePayload,
} from '@/lib/chatbot/zernio'

const EVOLUTION_API_URL = process.env.EVOLUTION_API_URL || 'http://178.238.238.158:8080'
const EVOLUTION_API_KEY = process.env.EVOLUTION_API_KEY || '42a447c1-3d74-4b52-9571-042c174f7621'
const EVOLUTION_INSTANCE = process.env.EVOLUTION_INSTANCE_NAME || 'gym_bot'

async function shouldUseZernioForInstance(instanceName?: string | null): Promise<boolean> {
  const hasZernioConfig = Boolean(
    process.env.ZERNIO_WHATSAPP_PHONE?.trim() &&
      process.env.ZERNIO_API_KEY?.trim() &&
      process.env.ZERNIO_ACCOUNT_ID?.trim()
  )
  if (!hasZernioConfig) return false

  const instance = (instanceName || EVOLUTION_INSTANCE).trim()
  const zernioSlug = (process.env.ZERNIO_TENANT_SLUG || 'titanus-gym').trim()
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { slug: zernioSlug },
      select: { evolutionInstanceName: true },
    })
    const targetInstance = (tenant?.evolutionInstanceName || EVOLUTION_INSTANCE).trim()
    return instance === targetInstance
  } catch {
    return instance === EVOLUTION_INSTANCE
  }
}

/**
 * Envía un mensaje de texto mediante Zernio (si está activo para la instancia)
 * o Evolution API v2 (formato directo { number, text }).
 */
export async function sendWhatsAppMessage(
  phone: string,
  text: string,
  instanceName?: string | null
) {
  if (await shouldUseZernioForInstance(instanceName)) {
    const res = await sendTextToPhoneViaZernio({ phone, text })
    return res.ok
      ? { success: true, data: { messageId: res.messageId, provider: 'zernio' } }
      : { success: false, error: res.error || 'Error enviando por Zernio' }
  }

  try {
    const cleanPhone = phone.replace(/[^0-9]/g, '')
    const instance = instanceName || EVOLUTION_INSTANCE
    const url = `${EVOLUTION_API_URL}/message/sendText/${instance}`

    const response = await axios.post(
      url,
      {
        number: cleanPhone,
        text: text,
      },
      {
        headers: {
          apikey: EVOLUTION_API_KEY,
          'Content-Type': 'application/json',
        },
      }
    )

    return { success: true, data: response.data }
  } catch (error: any) {
    console.error('Error al enviar WhatsApp vía Evolution API:', error?.response?.data || error.message)
    return { success: false, error: error.message }
  }
}

/**
 * Envía una imagen/media mediante Zernio (si está activo) o Evolution API v2
 * con fallback automático a texto si falla.
 */
export async function sendWhatsAppMedia(
  phone: string,
  mediaUrl: string,
  caption?: string,
  instanceName?: string | null
) {
  if (await shouldUseZernioForInstance(instanceName)) {
    const res = await sendMediaToPhoneViaZernio({
      phone,
      attachmentUrl: mediaUrl,
      caption,
    })
    if (res.ok) {
      return { success: true, data: { messageId: res.messageId, provider: 'zernio' } }
    }
    if (caption) {
      return await sendWhatsAppMessage(phone, caption, instanceName)
    }
    return { success: false, error: res.error || 'Error enviando media por Zernio' }
  }

  const cleanPhone = phone.replace(/[^0-9]/g, '')
  const instance = instanceName || EVOLUTION_INSTANCE
  const url = `${EVOLUTION_API_URL}/message/sendMedia/${instance}`

  try {
    const response = await axios.post(
      url,
      {
        number: cleanPhone,
        media: mediaUrl,
        mediatype: 'image',
        caption: caption || '',
        delay: 500,
      },
      {
        headers: {
          apikey: EVOLUTION_API_KEY,
          'Content-Type': 'application/json',
        },
        timeout: 15000,
      }
    )

    return { success: true, data: response.data }
  } catch (error: any) {
    console.error('Error al enviar WhatsApp Media, ejecutando fallback a texto:', error?.response?.data || error.message)
    // Fallback: Si no se pudo enviar la imagen, enviamos el texto para no trabar la experiencia del usuario
    if (caption) {
      return await sendWhatsAppMessage(phone, caption, instance)
    }
    return { success: false, error: error.message }
  }
}

/**
 * Envía un mensaje interactivo nativo (botones/lista) cuando Zernio está activo
 * y hace fallback automático a texto plano en Evolution API.
 */
export async function sendWhatsAppInteractive(
  phone: string,
  interactive: ZernioInteractivePayload,
  fallbackText: string,
  instanceName?: string | null
) {
  if (await shouldUseZernioForInstance(instanceName)) {
    const res = await sendInteractiveToPhoneViaZernio({
      phone,
      interactive,
      fallbackText,
    })
    return res.ok
      ? { success: true, data: { messageId: res.messageId, provider: 'zernio' } }
      : { success: false, error: res.error || 'Error enviando interactivo por Zernio' }
  }

  return sendWhatsAppMessage(phone, fallbackText, instanceName)
}
