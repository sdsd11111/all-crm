import { NextRequest, NextResponse } from 'next/server'
import { purgeExpiredConversations } from '@/lib/chatbot/purge'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  return handleCron(req)
}

export async function POST(req: NextRequest) {
  return handleCron(req)
}

async function handleCron(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const key = searchParams.get('key') || req.headers.get('authorization')?.replace('Bearer ', '')
    const cronSecret = process.env.CRON_SECRET || 'titanus_cron_secure_key_2026'
    if (key !== cronSecret) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }
    const result = await purgeExpiredConversations(new Date())
    return NextResponse.json({ success: true, ...result })
  } catch (error: any) {
    console.error('Error en cron de purga del chatbot:', error?.message || error)
    return NextResponse.json({ success: false, error: 'No se pudo purgar conversaciones vencidas' }, { status: 500 })
  }
}
