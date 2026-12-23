"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Trophy,
  Wallet,
  Settings,
  LogOut,
  X,
  Users,
  History,
  Megaphone,
  AlertTriangle,
} from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";

export const clubNavItems = [
  { name: "Recepción & Caja", href: "/club/dashboard", icon: LayoutDashboard, adminOnly: false, module: "dashboard" },
  { name: "Podio Coaches", href: "/club/evaluaciones", icon: Trophy, adminOnly: false, module: "evaluaciones" },
  { name: "Billetera & Canjes", href: "/club/billetera", icon: Wallet, adminOnly: false, module: "billetera" },
  { name: "Configuración QR", href: "/club/configuracion", icon: Settings, adminOnly: true, module: null },
  { name: "Configuración del bot", href: "/club/configuracion-bot", icon: Megaphone, adminOnly: true, module: null },
  { name: "Errores del bot", href: "/club/errores-bot", icon: AlertTriangle, adminOnly: true, module: null },
  { name: "Usuarios", href: "/club/usuarios", icon: Users, adminOnly: true, module: null },
  { name: "Auditoría", href: "/club/auditoria", icon: History, adminOnly: true, module: null },
];

interface ClubSidebarProps {
  onCloseMobile?: () => void;
  isMobileDrawer?: boolean;
}

export default function ClubSidebar({ onCloseMobile, isMobileDrawer = false }: ClubSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const theme = useTheme();
  const [waConnected, setWaConnected] = useState<boolean | null>(null);
  const isAdmin = !theme.role || theme.role === "OWNER" || theme.role === "ADMIN";
  const isTitanusBrand =
    theme.tenantSlug === "titanus-gym" ||
    (theme.tenantName || "").toLowerCase().includes("titanus");
  const allowedModules = theme.modules && theme.modules.length > 0
    ? theme.modules
    : ["dashboard", "evaluaciones", "billetera"];
  const visibleNavItems = clubNavItems.filter((item) => {
    if (item.adminOnly) return isAdmin;
    if (isAdmin) return true;
    return !item.module || allowedModules.includes(item.module);
  });

  useEffect(() => {
    if (!isAdmin) {
      setWaConnected(null);
      return;
    }
    async function checkWaStatus() {
      try {
        const res = await fetch("/api/whatsapp/status");
        if (res.ok) {
          const data = await res.json();
          setWaConnected(data.state === "open");
        } else {
          setWaConnected(false);
        }
      } catch {
        setWaConnected(false);
      }
    }
    checkWaStatus();
    const interval = setInterval(checkWaStatus, 15000);
    return () => clearInterval(interval);
  }, [isAdmin]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    document.cookie = "gym_session=; path=/; max-age=0;";
    document.cookie = "titanus_session=; path=/; max-age=0; SameSite=Strict";
    router.push("/login");
  };

  const asideClasses = isMobileDrawer
    ? "w-full h-full bg-[var(--bg-app,#03080F)] text-white flex flex-col justify-between p-4 select-none"
    : "hidden md:flex w-64 sticky top-16 h-[calc(100vh-4rem)] bg-[var(--bg-app,#03080F)] border-r border-[var(--border-card,rgba(0,245,212,0.15))] text-white flex-col justify-between p-4 select-none shrink-0 transition-colors duration-300";

  return (
    <aside className={asideClasses}>
      <div>
        <div className="flex items-center justify-between px-3 py-2 mb-4">
          <span className="text-[11px] font-bold tracking-widest uppercase text-zinc-500 font-display">
            {isTitanusBrand ? "Navegación" : "Navegación Fidelización"}
          </span>
          {isMobileDrawer && onCloseMobile && (
            <button
              onClick={onCloseMobile}
              className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 md:hidden"
              aria-label="Cerrar menú"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <nav className="space-y-1.5">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href;

            return (
              <Link
                key={item.name}
                href={item.href}
                onClick={onCloseMobile}
                className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-all ${
                  isActive
                    ? "text-black shadow-lg"
                    : "text-zinc-400 hover:text-white hover:bg-white/5"
                }`}
                style={
                  isActive
                    ? { backgroundColor: "var(--color-primary, #00F5D4)" }
                    : {}
                }
              >
                <Icon
                  className="w-5 h-5 transition-transform duration-200"
                  style={{
                    color: isActive ? "#000000" : "var(--color-primary, #00F5D4)",
                  }}
                />
                <span>{item.name}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3">
        {theme.staffName && (
          <div className="p-3 rounded-xl bg-[var(--bg-card,#05101C)] border border-[var(--border-card,rgba(0,245,212,0.15))] text-xs">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">Sesión</span>
            <span className="text-white font-bold block truncate">{theme.staffName}</span>
            <span className="text-zinc-400 text-[11px]">
              {isAdmin ? "Administrador" : "Usuario"}
            </span>
          </div>
        )}
        {/* Status WhatsApp solo para Admin; a los usuarios no les interesa */}
        {isAdmin && (
          <div className="p-3 rounded-xl bg-[var(--bg-card,#05101C)] border border-[var(--border-card,rgba(0,245,212,0.15))] text-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-zinc-400">Canal WhatsApp</span>
              {waConnected === true ? (
                <span
                  className="inline-flex items-center gap-1.5 font-bold"
                  style={{ color: "var(--color-primary, #00F5D4)" }}
                >
                  <span
                    className="w-2 h-2 rounded-full animate-pulse"
                    style={{ backgroundColor: "var(--color-primary, #00F5D4)" }}
                  ></span>
                  En Línea
                </span>
              ) : waConnected === false ? (
                <span className="inline-flex items-center gap-1.5 font-bold text-amber-500">
                  <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                  Desconectado
                </span>
              ) : (
                <span className="text-zinc-500 text-[11px]">Verificando...</span>
              )}
            </div>
            <span className="text-zinc-500 text-[11px] block">
              {waConnected ? "Servicio Activo" : "Requiere vinculación QR"}
            </span>
          </div>
        )}

        {/* Cerrar Sesión */}
        <button
          onClick={handleLogout}
          className="flex items-center gap-3 px-4 py-3 w-full rounded-xl text-sm font-medium text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
        >
          <LogOut className="h-5 w-5" />
          Cerrar Sesión
        </button>
      </div>
    </aside>
  );
}
