import { NextResponse } from 'next/server';
import { getTenantFromRequest } from '@/lib/getTenant';

export async function GET(req: Request) {
    try {
        const { tenant } = await getTenantFromRequest(req);

        const instanceName = tenant?.evolutionInstanceName || process.env.EVOLUTION_INSTANCE_NAME || 'gym_bot';
        const apiUrl = tenant?.evolutionApiUrl || process.env.EVOLUTION_API_URL || 'http://178.238.238.158:8080';
        const apiKey = tenant?.evolutionApiKey || process.env.EVOLUTION_API_KEY || '';

        const response = await fetch(
            `${apiUrl}/instance/connectionState/${instanceName}`,
            {
                headers: {
                    'apikey': apiKey
                },
                cache: 'no-store'
            }
        );

        const data = await response.json();
        const state = data?.instance?.state || data?.state || 'close';
        const isConnected = state === 'open';

        return NextResponse.json({
            connected: isConnected,
            state: state,
            instance: instanceName,
            version: '2.3.7'
        });
    } catch (error: any) {
        if (error?.status && error.status < 500) {
            return NextResponse.json({ error: error.message }, { status: error.status });
        }
        console.error('Error checking WhatsApp status:', error);
        return NextResponse.json({
            connected: false,
            state: 'error',
            error: 'Failed to check status'
        }, { status: 500 });
    }
}
