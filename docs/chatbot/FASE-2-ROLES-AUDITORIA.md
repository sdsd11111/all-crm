# Fase 2 · Roles, permisos, auditoría y monitor de recepción

Fecha: 2026-12-18. Estado: **implementado en local**, sin commit, sin push, sin
deploy y sin tocar el VPS. No contiene credenciales.

## 1. Alcance aprobado por el propietario

- Roles del gimnasio: solo **Admin del gimnasio** (`OWNER`/`ADMIN`) y **Manager**
  (`MANAGER`). No se crean roles separados de recepción o entrenador: el Manager
  es el encargado operativo de una o varias sedes (incluida la matriz si se asigna).
- **SuperAdmin** queda exactamente igual (SaaS: crea y administra gimnasios).
- Login único `/login` para Admin y Manager. El sistema detecta el rol; el
  Manager elige la sede al ingresar (si tiene varias asignadas).
- El monitor de recepción muestra solo datos operativos de Club de la sede;
  sin privacidad ni chatbot (esos quedan fuera de ALLCRM/Fase 2).

## 2. Modelo de datos (aditivo)

- `Staff` ya existía con `role`, `email`, `passwordHash`, `isActive`; no se
  modificaron tablas existentes de Club.
- Nueva tabla `StaffBranch`: asigna una o varias sedes a un usuario Manager
  (`tenantId`, `staffId`, `branchId`, único por staff+sede).
- Nueva tabla `AuditLog`: auditoría administrativa (`tenantId`, `actorType`,
  `actorId`, `actorRole`, `branchId`, `action`, `entityType`, `entityId`,
  `result`, `metadata` JSON, `createdAt`).
- Migración SQL aditiva e idempotente:
  `prisma/sql/20261218_roles_audit.sql` (también incluida en
  `scripts/apply-chatbot-sql.ts` para cuando el propietario autorice el deploy).
- Prisma schema actualizado (`StaffBranch`, `AuditLog` y relaciones aditivas).

## 3. Autenticación y sesión

- `/api/auth/login` mantiene intacto el login del propietario
  (`ownerEmail`/`ownerPasswordHash`, compatibilidad `Titanus Gym`) y agrega el
  login individual de Manager con **email + contraseña** (SHA-256, igual que el
  esquema existente del propietario).
- El token del Manager incluye `staffId`; `getTenantFromRequest` **revalida en
  cada petición** que el Staff siga activo, su rol real y sus sedes activas.
  Un Manager desactivado pierde acceso inmediatamente aunque su token siga vigente.
- Si el gimnasio está inactivo, se deniega el acceso.
- El login devuelve solo las sedes permitidas: el Admin ve todas las sedes de su
  empresa; el Manager solo las asignadas. Con varias sedes se muestra el selector
  ya existente en `/login`.
- `POST /api/club/branches/switch` valida que la sede solicitada pertenezca al
  tenant, esté activa y esté asignada al Manager antes de firmar el nuevo token
  (conservando `staffId`).

## 4. Permisos en servidor

Helpers en `lib/permissions.ts` (probados con tests) y `lib/api-guard.ts`:

- **Solo Admin (`OWNER`/`ADMIN`)**:
  - `POST /api/club/branches` (crear sedes).
  - `POST|PUT|DELETE /api/club/plans` (precios/planes oficiales).
  - `POST|PUT|DELETE /api/club/coaches` (personal/entrenadores).
  - `POST /api/club/config` (cashback/URL/configuración global).
  - `POST /api/club/setup-webhook`, `POST /api/whatsapp/logout`, `GET|POST /api/whatsapp/qr`.
  - `GET|POST /api/club/staff-users` (gestión de Managers).
  - `GET /api/club/audit` (auditoría).
  - APIs administrativas/legacy del bot (`/api/config`, `/api/dashboard/*`,
    `/api/logs`, `/api/clientes*`, `/api/upload`, `/api/ai/preview`,
    `/api/publicidad/enviar`, `/api/queue/clear`, `/api/diag`,
    `/api/whatsapp/groups`, `/api/whatsapp/test`).
  - Rutas de página: `/club/configuracion`, `/club/usuarios`, `/club/auditoria`,
    `/bot-dashboard`, `/cargar-clientes`, `/clientes`, `/configuracion`, `/logs`
    (bloqueadas por middleware; el Manager es redirigido a `/club/dashboard`).
- **Admin y Manager (con filtro de sede para Manager)**:
  - `GET /api/club/branches` (Manager solo sus sedes activas).
  - `GET /api/club/plans` (Manager solo planes aplicables a su sede activa).
  - `GET /api/club/coaches`, `GET /api/club/evaluaciones`, `GET /api/club/evaluaciones/list`.
  - `GET /api/club/payments` por sede activa; aprobar/rechazar solo pagos de
    una sede a la que el Manager tenga acceso.
  - `GET /api/club/customers/search`: el Manager solo encuentra socios con pagos
    en su sede activa.
  - `GET /api/club/wallet/audit`: para Manager métricas y socios solo de su sede
    activa; para Admin se conserva el comportamiento previo.
  - `POST /api/club/wallet` y `GET /api/club/wallet/history`: Manager solo sobre
    socios de su sede activa.
  - `GET|POST /api/club/passes`: tenant desde la sesión (ya no por query) y
    pases/socios filtrados por sede para Manager.
  - `GET /api/whatsapp/status`: requiere sesión válida y usa la instancia del
    tenant (sin fallback público a `gym_bot`).
  - `GET /api/club/qr/check`, `POST /api/club/qr/generate` (operativa de sede).
- **Otros**:
  - `GET /api/club/config` devuelve solo campos públicos del gimnasio
    (sin `evolutionApiKey`, `ownerPasswordHash`, etc.) y solo sincroniza el
    número de Evolution cuando el usuario es Admin.
  - Se retiraron literales de API key de Evolution en los archivos tocados
    (`config`, `setup-webhook`, `whatsapp/*`). Quedan otros archivos legacy
    pendientes de revisión/rotación fuera de esta fase.

## 5. Auditoría

- `lib/audit-sanitize.ts` redacta claves sensibles (`password`, `token`,
  `secret`, `apiKey`, `authorization`, `cookie`, `card`, etc.), acota cadenas,
  arrays y profundidad; `lib/audit.ts` registra best-effort (sin romper la acción
  si falla el log y sin imprimir metadata).
- Acciones registradas: `AUTH_LOGIN`, `BRANCH_CREATE`, `BRANCH_SWITCH`,
  `CONFIG_UPDATE`, `PLAN_CREATE/UPDATE/DELETE`, `COACH_CREATE/UPDATE/DELETE`,
  `PAYMENT_APPROVE/REJECT`, `WALLET_REDEEM`, `FRIEND_PASS_REDEEM`,
  `WEBHOOK_SETUP`, `WHATSAPP_LOGOUT`, `STAFF_CREATE/UPDATE/DEACTIVATE`.
- Pantalla `/club/auditoria` (Admin) y API `GET /api/club/audit?limit=100`
  (máximo 100, filtros opcionales `action` y `branchId`).

## 6. UI

- `ThemeProvider` expone `role` y `staffName`.
- `ClubSidebar`: muestra sesión/rol y oculta Gestión/Configuración a Managers;
  Admin ve `Configuración QR`, `Usuarios & Managers` y `Auditoría`.
- `TopHeaderSwitcher`: oculta el cambio al módulo Bot & Mensajes al Manager.
- Nueva página `/club/usuarios` (Admin): crear/editar Managers, asignar una o
  varias sedes, cambiar contraseña opcional y activar/desactivar.
- Nueva página `/club/auditoria` (Admin): listado de eventos recientes.
- `app/club/layout.tsx`: resuelve rol y sedes reales desde DB (revalidando Staff
  activo); fallback legacy de Titanus se conserva y su cuenta sigue como Admin.

## 7. Pruebas

- Nuevo `tests/roles/roles.test.ts` (8 pruebas): roles, denegación por defecto,
  permisos administrativos, acceso/filtro/resolución de sedes, rutas admin,
  redacción de auditoría, token con `staffId` y hash de contraseña.
- `npm run test:roles`: 8/8 OK.
- `npm run test:chatbot`: 21/21 OK (regresión del chatbot intacta).
- `npx tsc --noEmit`: OK.
- `npx prisma generate`: OK.
- `npx next build`: compilación de producción OK (62 rutas, sin errores; el helper
  de contraseña se movió a `lib/password.ts` para no cargar `node:crypto` en el
  middleware/Edge).

## 8. Cómo probar en local

1. Base local (nunca producción/VPS): aplicar la migración aditiva con
   `npm run chatbot:migrate` (requiere `DATABASE_URL` local) o ejecutar
   `prisma/sql/20261218_roles_audit.sql` en la copia local.
2. Iniciar ALLCRM local (`npm run dev`) y entrar con el dueño a `/login`.
3. En `/club/usuarios`, crear un Manager con una o dos sedes.
4. Cerrar sesión e ingresar con el email/contraseña del Manager en `/login`:
   elegir sede si tiene varias; verificar que dashboard/podio/billetera solo
   muestran su sede; que no aparecen Configuración/Usuarios/Auditoría/Bot;
   que las APIs administrativas responden 403.
5. Revisar `/club/auditoria` con el Admin (login, creación de Manager, cambio
   de sede, aprobación de pago, etc.). Verificar que nunca aparecen contraseñas
   ni tokens.
6. Desactivar el Manager desde `/club/usuarios` y comprobar que su sesión deja
   de operar en la siguiente petición.
7. Regresión: la cuenta actual de Titanus y el flujo de Club (sin cambios en el
   webhook/controlador) deben seguir funcionando.

## 9. Pendientes / notas

- No se aplicó la migración en ningún servidor ni se hizo commit/deploy.
- El propietario debe revisar y luego hacer commit/push/deploy cuando autorice;
  `deploy_all_crm.ps1` llama a `apply-chatbot-sql.ts`, que ahora aplica también
  `20261218_roles_audit.sql` (aditiva).
- El esquema de contraseña Staff usa SHA-256 para ser compatible con el login
  actual del propietario; un upgrade a hash con salt (bcrypt/argon2) queda como
  mejora de seguridad posterior, sin cambiar el login actual sin plan de migración.
- Roles de privacidad/recepción de Landing y módulo M3–M5 siguen fuera de este
  frente.
