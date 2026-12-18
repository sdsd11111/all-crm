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

- `Staff` ya existía con `role`, `email`, `passwordHash`, `isActive`; se agregan
  dos columnas aditivas: `username` (usuario de ingreso único, sin email) y
  `loginEnabled` (habilitar/deshabilitar acceso al panel sin desactivar a la
  persona como personal/coach de Club) y `panelModules` (módulos habilitados:
  `dashboard`, `evaluaciones`, `billetera`; `null` = todos por compatibilidad).
  No se modificaron reglas ni tablas funcionales existentes de Club.
- **Módulos por usuario:** el Admin elige en `/club/usuarios` qué módulos puede
  usar cada usuario (Recepción & Caja, Podio Coaches, Billetera & Canjes). Se
  valida en el token, middleware/rutas, menú lateral y APIs del servidor; el
  Admin conserva todos los módulos. En la lista de `/club/usuarios` los módulos
  son botones clicables para activar/desactivar por usuario (sin entrar a editar)
  y se muestran usuario y contraseña actual (guardada en `Staff.panelPassword`
  para el Admin; los usuarios creados antes de este campo deben editarse una vez
  para guardar su contraseña visible). `panelPassword` es solo para el Admin
  (las APIs de usuarios son owner-only); el login sigue validando `passwordHash`.
  El dashboard muestra primero “Solicitudes Pendientes en Mostrador” y ya no
  muestra el resumen global de monedero (ese resumen queda en Billetera).
- Nueva tabla `StaffBranch`: asigna una o varias sedes a un usuario del panel
  (`tenantId`, `staffId`, `branchId`, único por staff+sede).
- Nueva tabla `AuditLog`: auditoría administrativa (`tenantId`, `actorType`,
  `actorId`, `actorRole`, `branchId`, `action`, `entityType`, `entityId`,
  `result`, `metadata` JSON, `createdAt`).
- Migración SQL aditiva e idempotente:
  `prisma/sql/20261218_roles_audit.sql` (también incluida en
  `scripts/apply-chatbot-sql.ts` para cuando el propietario autorice el deploy).
  Script local dedicado: `npm run roles:migrate` (bloquea explícitamente el host
  del VPS y la base `titanus_gym`; ya aplicado solo en la copia local
  `All-crmlocal-3139301239`).
- Prisma schema actualizado (`Staff.username/loginEnabled`, `StaffBranch`,
  `AuditLog` y relaciones aditivas). `npx prisma generate` ejecutado.

## 3. Autenticación y sesión

- `/api/auth/login` mantiene intacto el login del propietario
  (`ownerEmail`/`ownerPasswordHash`, compatibilidad `Titanus Gym`) y agrega el
  login individual de usuarios operativos con **usuario + contraseña** (SHA-256,
  igual que el esquema existente del propietario). El campo de usuario acepta
  letras/números/punto/guion/guion bajo (3–30, minúsculas) y es único.
- Cualquier miembro activo del personal del gimnasio puede recibir usuario desde
  `/club/usuarios` (eligiéndolo por nombre con autocompletado de todo el gimnasio
  o creando un nombre nuevo); conserva su rol/ficha de personal y opera el panel
  como Manager con las sedes asignadas en `StaffBranch`.
- `username` define la cuenta de panel; `loginEnabled` controla el acceso al panel
  sin cambiar `isActive` del personal de Club. El token incluye `staffId`;
  `getTenantFromRequest` **revalida en cada petición** que el Staff siga activo,
  con acceso habilitado, `username` presente y sus sedes activas. Desactivar un
  usuario corta su acceso inmediatamente aunque su token siga vigente.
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
  (máximo 100, filtros opcionales `action`, `branchId`, `actorKey`, `dateFrom`
  y `dateTo`; devuelve `actorName`/`actorUsername`/`branchName` y listas de
  personas/acciones/sedes para filtrar por persona, acción, sede y rango de
  fechas). El guard de módulos de páginas ahora usa los módulos reales de la
  sesión en el layout (`ClubModuleGuard`), no el token viejo, para que un cambio
  de módulos desde Admin aplique al navegar sin cerrar sesión.
- UI: en Titanus se oculta el rótulo “Módulo Fidelización” y se usa “Inicio” en
  el selector del club; “Manager” se muestra como “Usuario” en la interfaz.

## 6. UI

- `ThemeProvider` expone `role` y `staffName`.
- `ClubSidebar`: muestra sesión/rol y oculta Gestión/Configuración a Managers;
  Admin ve `Configuración QR`, `Usuarios` y `Auditoría`.
- `TopHeaderSwitcher`: oculta el cambio al módulo Bot & Mensajes al Manager.
- Nueva página `/club/usuarios` (Admin): crear/editar usuarios, asignar una o
  varias sedes, cambiar contraseña opcional y activar/desactivar. Nombre con
  autocompletado desde el personal de todo el gimnasio; campos Usuario y
  Contraseña con botón **Generar** automático (`lib/user-credentials.ts`):
  usuario corto recordable (inicial + apellido + 2 dígitos, máx. 12, p. ej.
  `atorres42`, `dmontaleza42`) y contraseña de 8 caracteres. El
  autocompletado agrupa por nombre normalizado al personal repetido entre sedes
  (p. ej. “Carlos Rivas · Centro, Sur”) como una sola persona, incluidas
  variantes con apellido extra (p. ej. “David Alfonso Montaleza” y “David Alfonso
  Montaleza Quizphe” → “David Alfonso Montaleza Quizphe · Sur, UTPL”), y
  preselecciona sus sedes (`lib/staff-grouping.ts`); el usuario se crea una sola
  vez. El desplegable incluye a todo el personal activo de las 3 sedes.
- Nueva página `/club/auditoria` (Admin): listado de eventos con filtros por
  persona y acción, mostrando nombre del actor, sede y cuándo ingresó/hizo cada
  acción.
- `app/club/layout.tsx`: resuelve rol y sedes reales desde DB (revalidando Staff
  activo); fallback legacy de Titanus se conserva y su cuenta sigue como Admin.

## 7. Pruebas

- Nuevo `tests/roles/roles.test.ts` (14 pruebas): roles, denegación por defecto,
  permisos administrativos, acceso/filtro/resolución de sedes, rutas admin,
  redacción de auditoría, token con `staffId`, hash de contraseña, validación y
  generación automática de usuario/contraseña y agrupación de personal repetido
  por sede (incluidas variantes de nombre con apellido extra), módulos por
  usuario y plan pareja.
- `npm run test:roles`: 14/14 OK.
- `npm run test:chatbot`: 21/21 OK (regresión del chatbot intacta).
- `npx tsc --noEmit`: OK.
- `npx prisma generate`: OK.
- `npx next build`: compilación de producción OK (62 rutas, sin errores; el helper
  de contraseña se movió a `lib/password.ts` para no cargar `node:crypto` en el
  middleware/Edge).

## 8. Cómo probar en local

1. Base local (nunca producción/VPS): aplicar la migración aditiva con
   `npm run roles:migrate` (bloquea VPS/`titanus_gym`; ya aplicada en la copia
   local `All-crmlocal-3139301239`).
2. Iniciar ALLCRM local (`npm run dev`) y entrar con el dueño a `/login`.
3. En `/club/usuarios`, crear un usuario eligiendo personal del gimnasio (o
   escribiendo un nombre), generar usuario/contraseña y asignar una o dos sedes.
4. Cerrar sesión e ingresar con el usuario/contraseña en `/login`:
   elegir sede si tiene varias; verificar que dashboard/podio/billetera solo
   muestran su sede; que no aparecen Configuración/Usuarios/Auditoría/Bot;
   que las APIs administrativas responden 403.
5. Revisar `/club/auditoria` con el Admin (login, creación de usuario, cambio
   de sede, aprobación de pago, etc.). Es el historial de quién hizo qué y cuándo,
   sin contraseñas ni tokens. Si faltara la tabla en otra base, la API responde
   con aviso de aplicar `npm run roles:migrate` en vez de romper la pantalla.
6. Desactivar el Manager desde `/club/usuarios` y comprobar que su sesión deja
   de operar en la siguiente petición.
7. Regresión: la cuenta actual de Titanus y el flujo de Club (sin cambios en el
   webhook/controlador) deben seguir funcionando.

## 9. Pendientes / notas

- No se aplicó la migración en ningún servidor/VPS; solo en la base local de
  prueba `All-crmlocal-3139301239`. No se hizo deploy.
- El propietario debe revisar y luego hacer commit/push/deploy cuando autorice;
  `deploy_all_crm.ps1` llama a `apply-chatbot-sql.ts`, que ahora aplica también
  `20261218_roles_audit.sql` (aditiva).
- El esquema de contraseña Staff usa SHA-256 para ser compatible con el login
  actual del propietario; un upgrade a hash con salt (bcrypt/argon2) queda como
  mejora de seguridad posterior, sin cambiar el login actual sin plan de migración.
- Roles de privacidad/recepción de Landing y módulo M3–M5 siguen fuera de este
  frente.
