import { NextResponse } from 'next/server';
import getPool from '@/lib/mysql';
import { requireGymAdmin } from '@/lib/api-guard';

export async function GET(req: Request) {
    const guard = await requireGymAdmin(req);
    if (guard.errorResponse) return guard.errorResponse;
    try {
        if (!process.env.MYSQL_HOST) {
            return NextResponse.json({ error: "Falta configurar las variables de entorno (MYSQL_HOST) en Vercel." }, { status: 500 });
        }
        const pool = getPool();
        const [rows]: any = await pool.query(
            "SELECT * FROM cola_mensajes WHERE tipo = 'log' ORDER BY id DESC LIMIT 100"
        );

        return NextResponse.json(rows);
    } catch (error: any) {
        console.error("LOGS API ERROR:", error);
        const res: any = [];
        res.error = error.message;
        return NextResponse.json(res, { status: 500 });
    }
}
