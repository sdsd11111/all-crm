import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { getTenantFromRequest } from '@/lib/getTenant';
import { canAccessBotModule } from '@/lib/permissions';

async function fetchQrCode(req: Request) {
    const { tenant, role } = await getTenantFromRequest(req);
    if (!canAccessBotModule(role)) {
        return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 403 });
    }

    const apiUrl = tenant?.evolutionApiUrl || process.env.EVOLUTION_API_URL || 'http://178.238.238.158:8080';
    const apiKey = tenant?.evolutionApiKey || process.env.EVOLUTION_API_KEY || '';
    const instanceName = tenant?.evolutionInstanceName || process.env.EVOLUTION_INSTANCE_NAME || 'gym_bot';

    const response = await fetch(
        `${apiUrl}/instance/connect/${instanceName}`,
        {
            headers: {
                'apikey': apiKey
            },
            cache: 'no-store'
        }
    );

    const data = await response.json();

    if (data.code || data.base64) {
        try {
            if (data.base64) {
                const base64Data = data.base64.replace(/^data:image\/png;base64,/, '');
                const buffer = Buffer.from(base64Data, 'base64');
                return new Response(buffer as any, {
                    status: 200,
                    headers: {
                        'Content-Type': 'image/png',
                        'Cache-Control': 'no-store',
                    }
                });
            }

            const qrImageBuffer = await QRCode.toBuffer(data.code, {
                type: 'png',
                width: 512,
                margin: 2
            });

            return new Response(qrImageBuffer as any, {
                status: 200,
                headers: {
                    'Content-Type': 'image/png',
                    'Cache-Control': 'no-store',
                }
            });
        } catch (qrError) {
            console.error('QR Generation Error:', qrError);
            return NextResponse.json({
                success: false,
                error: 'Failed to generate QR image'
            }, { status: 500 });
        }
    } else {
        return NextResponse.json({
            success: false,
            error: data.message || 'No QR code available.'
        }, { status: 400 });
    }
}

export async function POST(req: Request) {
    try {
        return await fetchQrCode(req);
    } catch (error: any) {
        if (error?.status && error.status < 500) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        }
        console.error('Error fetching QR code:', error);
        return NextResponse.json({
            success: false,
            error: error.message || 'Failed to fetch QR code'
        }, { status: 500 });
    }
}

export async function GET(req: Request) {
    try {
        return await fetchQrCode(req);
    } catch (error: any) {
        if (error?.status && error.status < 500) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        }
        console.error('Error fetching QR code:', error);
        return NextResponse.json({
            success: false,
            error: error.message || 'Failed to fetch QR code'
        }, { status: 500 });
    }
}
