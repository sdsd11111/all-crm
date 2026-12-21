import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSuperAdminFromRequest } from '@/lib/auth'
import { generateChatbotApiKey, publicIntegration } from '@/lib/chatbot/auth'
import { ChatbotHttpError } from '@/lib/chatbot/errors'
import { chatbotErrorResponse, chatbotJson } from '@/lib/chatbot/http'

export const dynamic = 'force-dynamic'

const INSTANCE_PATTERN = /^[A-Za-z0-9_. -]+$/

function errorResponse(error: unknown) {
  if (error instanceof ChatbotHttpError) return chatbotErrorResponse(error)
  const message = (error as { message?: string })?.message || 'Error interno'
  if (message.includes('No autorizado')) {
    return NextResponse.json({ success: false, error: message }, { status: 401 })
  }
  return chatbotErrorResponse(error)
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await getSuperAdminFromRequest(req)
    const { id } = await params

    const tenant = await prisma.tenant.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        slug: true,
        isActive: true,
        evolutionInstanceName: true,
      },
    })
    if (!tenant) {
      return NextResponse.json({ success: false, error: 'Gimnasio no encontrado' }, { status: 404 })
    }

    const integrations = await prisma.chatbotIntegration.findMany({
      where: { tenantId: id },
      orderBy: { createdAt: 'asc' },
    })

    return chatbotJson({
      success: true,
      tenant,
      integrations: integrations.map(publicIntegration),
    })
  } catch (error) {
    return errorResponse(error)
  }
}

// POST /api/superadmin/tenants/[id]/chatbot
// Alta/actualización de la integración. Apagada por defecto. Solo SuperAdmin.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await getSuperAdminFromRequest(req)
    const { id } = await params
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ success: false, error: 'Solicitud inválida' }, { status: 400 })
    }

    const input = body as Record<string, unknown>
    if (
      Object.keys(input).some(
        (key) => !['evolutionInstanceName', 'enabled', 'textEnabled', 'audioEnabled', 'imageEnabled'].includes(key)
      )
    ) {
      return NextResponse.json({ success: false, error: 'La solicitud contiene campos no permitidos' }, { status: 400 })
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        isActive: true,
        evolutionInstanceName: true,
      },
    })
    if (!tenant) {
      return NextResponse.json({ success: false, error: 'Gimnasio no encontrado' }, { status: 404 })
    }

    const instanceName =
      typeof input.evolutionInstanceName === 'string'
        ? input.evolutionInstanceName.trim()
        : (tenant.evolutionInstanceName || '').trim()
    if (!instanceName || instanceName.length > 100 || !INSTANCE_PATTERN.test(instanceName)) {
      return NextResponse.json({ success: false, error: 'Instancia de Evolution inválida' }, { status: 400 })
    }
    if (!tenant.evolutionInstanceName || instanceName !== tenant.evolutionInstanceName) {
      return NextResponse.json(
        { success: false, error: 'La instancia debe coincidir con la instancia de Evolution configurada para esta empresa' },
        { status: 400 }
      )
    }

    const enabled = input.enabled === true
    const textEnabled = input.textEnabled === true
    const audioEnabled = input.audioEnabled === true
    const imageEnabled = input.imageEnabled === true

    if ((enabled || textEnabled || audioEnabled || imageEnabled) && !tenant.isActive) {
      return NextResponse.json({ success: false, error: 'La empresa está inactiva' }, { status: 400 })
    }
    if (enabled && !textEnabled) {
      return NextResponse.json(
        { success: false, error: 'El piloto inicia con el canal de texto habilitado' },
        { status: 400 }
      )
    }
    if (audioEnabled && (!enabled || !textEnabled)) {
      return NextResponse.json(
        { success: false, error: 'Para habilitar notas de voz, el chatbot debe estar activado con texto' },
        { status: 400 }
      )
    }
    if (imageEnabled) {
      return NextResponse.json(
        { success: false, error: 'Las imágenes y videos quedan deshabilitados por ahora' },
        { status: 400 }
      )
    }

    const duplicateInstance = await prisma.chatbotIntegration.findUnique({
      where: { evolutionInstanceName: instanceName },
    })
    if (duplicateInstance && duplicateInstance.tenantId !== id) {
      return NextResponse.json(
        { success: false, error: 'La instancia ya está autorizada para otra empresa' },
        { status: 409 }
      )
    }

    const existing = await prisma.chatbotIntegration.findFirst({ where: { tenantId: id } })
    const now = new Date()

    const saved = existing
      ? await prisma.chatbotIntegration.update({
          where: { id: existing.id },
          data: {
            evolutionInstanceName: instanceName,
            enabled,
            textEnabled,
            audioEnabled,
            imageEnabled: false,
            activationVersion: { increment: 1 },
            activatedAt: enabled ? (existing.enabled ? existing.activatedAt : now) : null,
            activatedBy: enabled ? (existing.enabled ? existing.activatedBy : admin.adminId) : null,
          },
        })
      : await prisma.chatbotIntegration.create({
          data: {
            tenantId: id,
            evolutionInstanceName: instanceName,
            enabled,
            textEnabled,
            audioEnabled,
            imageEnabled: false,
            activatedAt: enabled ? now : null,
            activatedBy: enabled ? admin.adminId : null,
          },
        })

    await prisma.chatbotAuditEvent.create({
      data: {
        tenantId: id,
        actorAdminId: admin.adminId,
        action: enabled ? 'chatbot.enabled' : existing?.enabled ? 'chatbot.disabled' : 'chatbot.configured',
        detail: {
          evolutionInstanceName: instanceName,
          enabled,
          textEnabled,
          audioEnabled,
          imageEnabled: false,
          activationVersion: saved.activationVersion,
        },
      },
    })

    return chatbotJson({ success: true, integration: publicIntegration(saved) })
  } catch (error) {
    return errorResponse(error)
  }
}

// PATCH /api/superadmin/tenants/[id]/chatbot  { "action": "rotate-key" }
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await getSuperAdminFromRequest(req)
    const { id } = await params
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body) || (body as { action?: unknown }).action !== 'rotate-key') {
      return NextResponse.json({ success: false, error: 'Acción inválida' }, { status: 400 })
    }

    const existing = await prisma.chatbotIntegration.findFirst({ where: { tenantId: id } })
    if (!existing) {
      return NextResponse.json({ success: false, error: 'La empresa no tiene integración de chatbot configurada' }, { status: 404 })
    }

    const key = generateChatbotApiKey()
    const updated = await prisma.chatbotIntegration.update({
      where: { id: existing.id },
      data: {
        apiKeyHash: key.hash,
        apiKeyLast4: key.last4,
        apiKeyRotatedAt: new Date(),
      },
    })

    await prisma.chatbotAuditEvent.create({
      data: {
        tenantId: id,
        actorAdminId: admin.adminId,
        action: 'chatbot.key_rotated',
        detail: { apiKeyLast4: key.last4 },
      },
    })

    return chatbotJson({
      success: true,
      integration: publicIntegration(updated),
      apiKey: key.raw,
      warning: 'Guarda esta credencial ahora. No se volverá a mostrar completa.',
    })
  } catch (error) {
    return errorResponse(error)
  }
}
