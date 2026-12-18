import { NextResponse } from 'next/server';
import getPool from '@/lib/mysql';
import { requireGymAdmin } from '@/lib/api-guard';

export async function POST(req: Request) {
    const guard = await requireGymAdmin(req);
    if (guard.errorResponse) return guard.errorResponse;
    try {
        const pool = getPool();
        await pool.query("DELETE FROM cola_mensajes WHERE estado = 'pendiente'");
        return NextResponse.json({ success: true });
    } catch (error: any) {
        console.error("QUEUE CLEAR ERROR:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
