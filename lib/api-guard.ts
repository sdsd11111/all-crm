import { NextResponse } from 'next/server'
import { getTenantFromRequest, type TenantRequestContext } from '@/lib/getTenant'
import { canManageConfiguration } from '@/lib/permissions'

/**
 * Guard para APIs administrativas/legacy del bot: exige sesion valida de
 * administrador del gimnasio (OWNER/ADMIN). Devuelve response de error lista.
 */
export async function requireGymAdmin(
  req: Request
): Promise<{ ctx: TenantRequestContext | null; errorResponse: NextResponse | null }> {
  try {
    const ctx = await getTenantFromRequest(req)
    if (!canManageConfiguration(ctx.role)) {
      return {
        ctx: null,
        errorResponse: NextResponse.json(
          { error: 'No autorizado: solo el administrador del gimnasio' },
          { status: 403 }
        ),
      }
    }
    return { ctx, errorResponse: null }
  } catch (error: any) {
    return {
      ctx: null,
      errorResponse: NextResponse.json(
        { error: error?.message || 'No autorizado' },
        { status: error?.status || 401 }
      ),
    }
  }
}
