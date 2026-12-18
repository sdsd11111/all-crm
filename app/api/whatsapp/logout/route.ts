import { NextResponse } from 'next/server';
import { getTenantFromRequest } from '@/lib/getTenant';
import { canAccessBotModule } from '@/lib/permissions';
import { recordAudit } from '@/lib/audit';

export async function POST(req: Request) {
    try {
        const { tenant, role, tenantId, staffId, branchId } = await getTenantFromRequest(req);
        if (!canAccessBotModule(role)) {
            return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 403 });
        }

        const apiUrl = tenant?.evolutionApiUrl || process.env.EVOLUTION_API_URL || 'http://178.238.238.158:8080';
        const apiKey = tenant?.evolutionApiKey || process.env.EVOLUTION_API_KEY || '';
        const instanceName = tenant?.evolutionInstanceName || process.env.EVOLUTION_INSTANCE_NAME || 'gym_bot';

        console.log(`Attempting to logout instance: ${instanceName}`);

        const response = await fetch(
            `${apiUrl}/instance/logout/${instanceName}`,
            {
                method: 'DELETE',
                headers: {
                    'apikey': apiKey,
                    'Content-Type': 'application/json'
                }
            }
        );

        const data = await response.json();

        await recordAudit({
            tenantId,
            actor: { type: 'OWNER', id: staffId ?? null, role },
            branchId: branchId ?? null,
            action: 'WHATSAPP_LOGOUT',
            entityType: 'Tenant',
            entityId: tenantId,
            metadata: { instanceName },
        });

        return NextResponse.json({
            success: true,
            data: data
        });
    } catch (error: any) {
        if (error?.status && error.status < 500) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        }
        console.error('Error logging out:', error);
        return NextResponse.json({
            success: false,
            error: error.message || 'Failed to logout'
        }, { status: 500 });
    }
}
