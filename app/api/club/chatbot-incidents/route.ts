import { NextResponse } from 'next/server'
import { requireGymAdmin } from '@/lib/api-guard'
import { getChatbotDb } from '@/lib/chatbot/db'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const { ctx, errorResponse } = await requireGymAdmin(req)
    if (errorResponse) return errorResponse
    if (!ctx) return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 401 })

    const url = new URL(req.url)
    const rawLimit = Number(url.searchParams.get('limit') || 100)
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 200) : 100
    const kind = (url.searchParams.get('kind') || '').trim()
    const db = getChatbotDb()
    const incidents = await db.chatbotIncidentLog.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(kind ? { kind } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    return NextResponse.json({ success: true, incidents })
  } catch (error: any) {
    const message = error?.message || 'No se pudieron cargar los logs del bot'
    return NextResponse.json(
      {
        success: false,
        error: message,
        ...(error?.code === 'P2021'
          ? { hint: 'Falta aplicar la migración 0009_incident_log en la base del chatbot.' }
          : {}),
      },
      { status: error?.status || 500 }
    )
  }
}
