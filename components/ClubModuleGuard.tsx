'use client'

import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useTheme } from '@/components/ThemeProvider'
import { canAccessClubPathByModules, firstAllowedClubPath } from '@/lib/panel-modules'

/**
 * Guard de módulos en cliente usando los módulos reales que el layout cargó
 * desde la base (no los del token, que pueden quedar viejos si el Admin cambia
 * los módulos con la sesión abierta). Las APIs igual validan en servidor.
 */
export default function ClubModuleGuard() {
  const pathname = usePathname()
  const router = useRouter()
  const theme = useTheme()

  useEffect(() => {
    if (!pathname) return
    const role = theme.role || 'OWNER'
    if (role === 'OWNER' || role === 'ADMIN') return
    if (canAccessClubPathByModules(role, theme.modules, pathname)) return
    const target = firstAllowedClubPath(role, theme.modules)
    if (target !== pathname) router.replace(target)
  }, [pathname, router, theme.role, theme.modules])

  return null
}
