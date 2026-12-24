# Chatbot SaaS en ALLCRM · fase demo conectada

Rama local: `main`. Los cambios de IA con herramientas están en local, sin push ni despliegue.

## Qué quedó implementado

- **Plano de control en ALLCRM (tablas nuevas, sin tocar Club):**
  - `ChatbotIntegration`: una integración por empresa/instancia, `enabled=false` por defecto, canales desactivados por defecto, `activationVersion`, hash de credencial y últimos 4 caracteres.
  - `ChatbotAuditEvent`: auditoría de activación, configuración y rotación de credencial.
- **Base privada del chatbot:** `CHATBOT_DATABASE_URL` con `ChatbotSettings`. Contiene solo información operativa mínima por sede (horarios/excepciones) e información general aprobada (`generalInfo`: descripción, servicios, instalaciones, beneficios, FAQ y notas, sin precios ni horarios). No contiene personalidad de IA, instrucciones, enlaces, precios oficiales, promociones ni expedientes de privacidad.
- **SuperAdmin:** sección `6. Chatbot IA · Módulo SaaS` en el detalle del tenant.
  - Solo SuperAdmin puede activar, desactivar o rotar la credencial.
  - La instancia debe coincidir con `Tenant.evolutionInstanceName`; no crea ni desconecta instancias de Evolution.
  - El piloto solo permite texto. Audio e imagen se rechazan hasta la fase de privacidad y pruebas correspondientes.
  - No reutiliza `Tenant.moduleMensajeria`.
- **API privada servidor a servidor** (credencial `cbt_...`; en base solo se guarda SHA-256):
  - `GET /api/internal/chatbot/catalog`: lectura de solo lectura de `MembershipPlan` y `Branch` activos, respetando planes globales y `branchId` separado por comas. No aplica cashback al precio.
  - `GET|PUT /api/internal/chatbot/settings`: configuración complementaria por sede con versión optimista. Rechaza personalidad, instrucciones, precios, promociones o cualquier campo no permitido; valida que cada `branchId` pertenezca a la empresa.
  - `POST /api/internal/chatbot/simulate`: simulación interna en seco, sin IA, sin Evolution, sin alta de socio y sin memoria. La interfaz de simulador fue retirada de `/admin` por indicación del propietario; el endpoint interno se conserva para pruebas de backend.
  - `GET|POST|PATCH /api/superadmin/tenants/[id]/chatbot`: consulta, configuración y rotación de credencial.
- **Simulador demo:** responde precios exclusivamente desde planes oficiales de ALLCRM, horarios desde la configuración por sede y deriva privacidad o atención humana sin IA. Es solo una herramienta interna de pruebas en seco; el chat real de WhatsApp usa IA con herramientas.
- **Pruebas:** `npm run test:chatbot` (21 pruebas). `npx tsc --noEmit` correcto.

## Motor SaaS · base implementada

- Punto de decisión en `/api/club/webhook/whatsapp` **antes** de crear socio/billetera. Si la empresa/instancia no tiene el chatbot activo, Club sigue exactamente igual.
- Clasificador: comandos y estados de Club, consultas comerciales, privacidad, atención humana y multimedia no soportada.
- Puente de solo lectura con Club: reconoce `Customer` por teléfono dentro de la empresa; no crea ni modifica socios, billeteras, pagos ni evaluaciones.
- Cola persistente (`ChatbotInboundEvent`, `ChatbotBatch`, `ChatbotConversation`, `ChatbotOutbox`) con deduplicación por empresa/instancia/mensaje, debounce de texto 8 s, máximo 12 s (respuesta percibida ~10 s), vencimiento de memoria 720 h y control `BOT` / `HUMAN` / `PRIVACY_HOLD`.
- Worker de texto (`npm run chatbot:worker` o `npm run chatbot:worker -- --once`): reclama lotes vencidos, revalida activación/versión, conversación y estado de Club antes de responder, llama al proveedor de IA configurado (si falta clave, deriva a recepción), guarda historial recortado y crea outbox idempotente.
- Proveedor configurable por entorno: `CHATBOT_AI_PROVIDER=groq` con `GROQ_API_KEY` (modelo por defecto `openai/gpt-oss-120b`), `CHATBOT_AI_PROVIDER=deepseek` con `DEEPSEEK_API_KEY` (modelo por defecto `deepseek-chat`, endpoint `https://api.deepseek.com`) o `CHATBOT_AI_PROVIDER=openai` + `OPENAI_API_KEY`. Variables opcionales `DEEPSEEK_BASE_URL`/`DEEPSEEK_MODEL`. Las claves viven solo en `.env.local` del servidor, nunca en el código ni en documentos. Para la transcripción de audios se usa `GEMINI_API_KEY` y `GEMINI_TRANSCRIBE_MODEL` (por defecto `gemini-3.5-flash-lite`; clave validada localmente el 2026-12-19 para texto y audio). `gemini-2.5-flash` devuelve 404 con claves nuevas.
- Envío real por Evolution solo con `CHATBOT_SEND_ENABLED=true`; si se activa, los fallos de red quedan `UNCERTAIN` sin reintento ciego. En producción el demo tiene `CHATBOT_SEND_ENABLED=true`; en local sin envío las respuestas quedan en outbox `PENDING`.
- Variables nuevas: `CHATBOT_CONVERSATION_SECRET` (32+), `CHATBOT_AI_PROVIDER`, `GROQ_API_KEY`/`OPENAI_API_KEY`, `GROQ_MODEL`/`OPENAI_MODEL` (opcional), `CHATBOT_SEND_ENABLED` (por defecto apagado), `GEMINI_API_KEY`/`GEMINI_TRANSCRIBE_MODEL`, `CHATBOT_PRIVACY_PORTAL_URL` (portal de la landing; si está vacío no se envían avisos de privacidad).
- **Consentimiento de privacidad (Fase 3A, 2026-12-21):**
  - Solo aplica a **clientes existentes con cédula válida** (`Customer.cedula`). Los leads (nombre + teléfono, sin cédula, incluidos los que crea el bot con `leadSource = 'CHATBOT'`) no requieren aceptación y se atienden normal.
  - Si el cliente aún no aceptó (`PENDING`/sin registro/`WITHDRAWN`), el bot no responde con IA: emite/reemite su enlace personalizado `/privacidad?t=<token>` (solo se guarda el hash del token), guarda el último mensaje pendiente en `ChatbotPrivacyNotice.pendingMessage` y deja la conversación en `PRIVACY_PENDING`.
  - La landing (`lib/privacy-portal.js`) guarda la constancia en `privacy_notice_responses`, avisa a ALLCRM por `POST /api/internal/chatbot/privacy-notice` y marca `allcrm_synced_at` (reintenta en la siguiente carga si falló).
  - **ACCEPTED:** ALLCRM registra la decisión, vuelve la conversación a `BOT`, envía un WhatsApp de confirmación y reprocesa el último mensaje pendiente. **DECLINED:** pasa a `HUMAN` con acuse y cancela lotes pendientes. Opción B: una aceptación por cliente vale hasta que la retire.
  - **Baja (Fase 3B):** la tool `solicitar_baja_privacidad` (solo con consentimiento `ACCEPTED`) pasa a `PRIVACY_CONFIRM` y pregunta SÍ/NO; al confirmar marca `WITHDRAWN`, ejecuta `executePrivacyErasure` (borra aviso/consentimiento/outbox/textos, anonimiza `Customer` y `remoteJid`, limpia comentarios de evaluaciones y descripciones de billetera, llama a la landing para borrar `privacy_notice_responses`), deja la conversación en `PRIVACY_HOLD` y registra `AuditLog` `PRIVACY_DELETION_COMPLETED` (sin datos personales). Matriz completa en `PRIVACIDAD-ELIMINACION-3B.md`.
  - Requiere migraciones `0004_privacy_notice` y `0005_privacy_consent`, caída de `landing_updates.sql` (columna `allcrm_synced_at`), `CHATBOT_PRIVACY_PORTAL_URL` y `CHATBOT_PRIVACY_ERASE_SECRET` / `PRIVACY_ERASE_SECRET` (mismo valor en ALLCRM y landing) para borrar constancias de la landing.

## IA con herramientas (tool calling)

- `lib/chatbot/tools.ts` registra 10 herramientas server-side: `consultar_planes`, `consultar_horarios`, `consultar_sedes` (dirección/teléfono oficial de `Branch`), `consultar_informacion_general` (información aprobada por empresa guardada en `ChatbotSettings.generalInfo`), `consultar_promociones`, `consultar_membresia`, `consultar_saldo`, `consultar_cashback`, `derivar_privacidad`, `derivar_humano`. El reinicio es solo el comando determinista `/reset` (no se expone tool a la IA).
- La IA interpreta lenguaje natural, mantiene contexto reciente recortado (últimos 8 turnos) y decide qué herramienta llamar. El prompt ya no incrusta catálogo, horarios, promociones, nombre ni datos de socio.
- Las herramientas usan únicamente el contexto del tenant cargado por el servidor (planes/sedes de `MembershipPlan`/`Branch`, configuración de sede, lectura de `Customer`/`Wallet` por `tenantId + phone`). El modelo no puede elegir `tenantId` ni cliente en los argumentos.
- `consultar_membresia`, `consultar_saldo` y `consultar_cashback` devuelven una respuesta factual formateada directamente desde el servidor; el saldo/membresía no se envía al modelo. La billetera congelada muestra saldo efectivo `$0.00` con aviso, igual que la regla de visualización de Club.
- `consultar_horarios` revisa excepciones por fecha antes que el horario semanal; las fechas de promociones se evalúan en `America/Guayaquil`.
- `derivar_privacidad` y `derivar_humano` son control del servidor: cambian `controlMode` (`PRIVACY_HOLD`/`HUMAN`) y no acceden a expedientes. El reinicio no es una tool de la IA: solo existe el comando determinista `/reset`.
- **Información general:** `ChatbotSettings.generalInfo` (migración `0003_general_info`, aditiva) guarda por empresa descripción, servicios, instalaciones, beneficios, FAQ y notas aprobadas, sin precios/horarios/pagos. La tool `consultar_informacion_general` la expone; la disponibilidad por sede y políticas no confirmadas se derivan a recepción. Migración manual: `prisma/chatbot/migrations/0003_general_info/migration.sql` (también la aplica `scripts/apply-chatbot-sql.ts`).
- **Sin determinismo para lenguaje natural:** privacidad, baja ambigua, atención humana y consultas comerciales los interpreta la IA con tools (`derivar_privacidad`, `derivar_humano`, consultas y respuestas). No hay filtros por palabras clave en el clasificador para esos intents. Al usar `derivar_privacidad`, el servidor pasa a `PRIVACY_HOLD`, limpia el historial comercial previo, conserva la entrada de privacidad y envía una respuesta fija; no ejecuta retiros automáticos. El determinismo queda solo para puertas técnicas: `/reset`, QR/estados Club, canal multimedia/audio, dedup y guardrails del servidor.
- **Audios (entrada por nota de voz):** con `audioEnabled` activo en la integración, el webhook guarda solo una referencia técnica al audio (no el audio/base64); el worker descarga el audio desde Evolution (`getBase64FromMediaMessage`), lo transcribe con Gemini (`GEMINI_API_KEY`, modelo `GEMINI_TRANSCRIBE_MODEL` por defecto `gemini-3.5-flash-lite`), descarta el temporal y procesa el texto como turno normal. Si la transcripción contiene una solicitud explícita de privacidad, va a `PRIVACY_HOLD` sin IA. Si falla la transcripción, envía acuse y deriva a `HUMAN`. La descarga/transcripción usa `lib/chatbot/audio.ts`. En demo `audioEnabled` sigue apagado hasta el deploy y la prueba con nota de voz real.
- **Memoria (LLM2) y purga de 720 h:** `ChatbotConversation.summary` guarda un resumen estructurado (tema, sede, plan consultado, opciones mostradas en orden, elección explícita, pregunta pendiente) generado por una segunda llamada al mismo proveedor después de responder; no guarda nombres, teléfonos, cédulas, correos, documentos, precios ni enlaces (además se sanitiza). Si falla el resumen, la conversación continúa sin bloquearse. La purga física (`purgeExpiredConversations`) borra conversaciones con `expiresAt <= ahora` (no toca Club, privacidad ni auditoría); se ejecuta cada 10 min en el worker y también puede lanzarse por `GET/POST /api/cron/chatbot-purge` con `CRON_SECRET`. Al llegar a 720 h, un mensaje nuevo reinicia historial/resumen de esa conversación. Requiere migración `0006_conversation_summary`.
- **Promociones informativas:** se editan por sede desde la landing `/admin` y desde el panel ALLCRM (`/club/promociones`, solo Admin) sobre la misma `ChatbotSettings`; cada cambio queda auditado (`CHATBOT_PROMOTIONS_UPDATE`, origen landing/panel). El bot anuncia las promociones activas y vigentes **una sola vez al iniciar la conversación** (se añaden a la primera respuesta del worker; si la respuesta ya las incluye no se duplican) y no las repite en los siguientes mensajes. Siguen siendo informativas: no modifican precios oficiales de `MembershipPlan`.
- **Mensajes mixtos:** si un mensaje combina una solicitud privada (o queja/atención humana) con una consulta comercial, la IA llama en el mismo turno a `derivar_privacidad`/`derivar_humano` y a las tools comerciales; el servidor combina el acuse fijo y la respuesta comercial en un solo mensaje y conserva `PRIVACY_HOLD`/`HUMAN` (con historial comercial limpio en privacidad).
- **Imágenes/videos:** por ahora se ignoran con aviso fijo ("no puedo ver imágenes, videos ni archivos") sin derivar a humano ni cambiar el modo de la conversación; el audio apagado avisa que no puede escucharse.
- **Número autorizado / número de pruebas (local, sin deploy):** nuevas tablas `ChatbotAdminPhone` (whitelist por empresa) y `ChatbotCorrection` (migración `0010_admin_corrections`, incluida en `apply-chatbot-sql.ts`). Los números autorizados se configuran en `/club/configuracion-bot` → pestaña **Número autorizado** (API `GET|PUT|DELETE /api/club/chatbot-admin`, solo Admin). Desde ese WhatsApp el bot reconoce comandos deterministas: `/corregir <instrucción>` guarda una corrección (máx. 30 por empresa, 500 caracteres), `/correcciones` lista, `/borrar <id>` elimina y `/ayuda` muestra la ayuda; `/reset` sigue funcionando. El número autorizado no se registra como socio/lead, no pasa a atención humana/privacidad y su texto siempre se atiende con el bot (salvo QR de Club); el worker carga las correcciones activas de la empresa y las incluye en el prompt como reglas del negocio (sin cambiar precios/horarios oficiales, que siguen viniendo de `MembershipPlan` y herramientas). Las correcciones guardadas se ven/eliminan también desde el panel y las acciones quedan auditadas (`CHATBOT_CORRECTION_SAVE`/`DELETE`, `CHATBOT_ADMIN_PHONES_UPDATE`).
- **Reinicio:** `/reset` es el único comando que reinicia la conversación (frases naturales como `reiniciar` o `empezar de nuevo` ya no la reinician). Al procesarse, reemplaza lotes pendientes, elimina de la base la fila `ChatbotConversation` de ese número (`tenantId + instancia + conversationKey`), borra lotes y salidas anteriores, y limpia el texto de eventos de entrada de ruta bot conservando solo la clave técnica de deduplicación. Las entradas de privacidad/atención humana se conservan intactas y `/reset` no sale de `PRIVACY_HOLD`. No modifica registros de Club.
- Coordinación con Club intacta: QR, comandos y estados pendientes `MEM`/`RET`/`EVAL` siguen decidiéndose antes de la IA en el webhook; al no haber estado pendiente, el bot retoma. No se copió ni modificó el controlador de Club.
- Guardrails del servidor: las respuestas del modelo se validan contra precios oficiales y enlaces permitidos; una invención deriva a recepción. Las respuestas factuales del servidor se marcan `serverAuthored` y solo se valida longitud.
- `consultar_informacion_general` lee únicamente `ChatbotSettings.generalInfo` aprobada por empresa; nunca se usan `.md` para precios u horarios oficiales.

## Roles, auditoría y monitor (Fase 2, local)

- SuperAdmin (SaaS) igual; Admin del gimnasio (`OWNER`/`ADMIN`) con todas las sedes; usuario operativo vinculado a Staff con `username` sin email, `loginEnabled` y una o varias sedes (`StaffBranch`). Detalle y pruebas en `FASE-2-ROLES-AUDITORIA.md`.
- Login único `/login` (Admin y usuario operativo); el usuario elige sede entre las asignadas. Permisos validados en servidor y revalidación de Staff activo/acceso/sedes en cada petición.
- Auditoría aditiva `AuditLog` (sin contraseñas/tokens/contenido sensible), pantalla `/club/auditoria` (Admin) y gestión de usuarios en `/club/usuarios` (Admin) con nombre autocompletado del personal y generadores de usuario/contraseña.
- Monitor de recepción: `/club/dashboard` con datos operativos de Club filtrados por sede; sin privacidad M3–M5 ni chatbot.

## Qué NO está todavía

- Pruebas de regresión completas del webhook original de Club con todos sus flujos simulados (las pruebas actuales son unitarias/sintéticas).
- Imágenes, estadísticas y módulo de privacidad M3–M5 (frente Landing).
- Promociones oficiales con modelo propio en ALLCRM.
- Audio habilitado en demo (clave Gemini validada localmente; falta deploy, activar `audioEnabled=1` y probar con nota de voz real).
- Fase 2 implementada en local (roles Admin/Manager, sedes, permisos en servidor, auditoría y monitor): falta probar flujo completo en local y deploy autorizado.
- Club (local): plan pareja con búsqueda o creación de la pareja nueva (nombre+cédula+teléfono), activa y notifica a ambos, cashback 50/50 sin referido (100% al referidor si hay referido), 2 pases de amigo para cada uno y `Payment.partnerCustomerId`; pase de amigo/Gymbro que guarda al amigo como lead (`Customer.isLead/leadSource = GYMBRO`, wallet $0.00) para que el chatbot lo reconozca. Ver `CLUB-PAREJA-LEAD-GYMBRO.md`.
- Pagos en línea (Fase 3) y referidos/cashback/pareja (Fase 4); requieren decisiones aprobadas.
- Push/deploy de los cambios locales pendientes (requiere autorización del propietario).
- Migraciones Prisma formales; los SQL del chatbot siguen siendo manuales y aditivos.

## Nota de la demo local actual

Para la demo local se usó la copia de pruebas `All-crmlocal-3139301239` (MariaDB 10.11) y se crearon ahí las tres tablas nuevas, sin tocar las existentes. `CHATBOT_DATABASE_URL` apunta a esa misma copia local durante la demo; en el VPS se mantendrá separada en `allcrm_chatbot`. La demo usa el tenant existente `fitzone-demo` (FitZone Demo), con sus 3 sedes y planes actuales en solo lectura; no se modificaron sus datos comerciales.

## Puesta en marcha local (solo base sintética)

1. Crear una base local/sintética para el chatbot y otra copia local para ALLCRM. **No usar la base de producción.**
2. Aplicar manualmente los SQL:
   - `prisma/sql/20261216_chatbot_integration.sql` en la base local de ALLCRM.
   - `prisma/chatbot/migrations/0001_init/migration.sql` en la base local del chatbot.
3. Definir en el entorno local:
   - `CHATBOT_DATABASE_URL=...` (base privada del chatbot).
   - `DATABASE_URL=...` (copia local sintética de ALLCRM).
4. Generar clientes: `npm run generate`.
5. Arrancar ALLCRM en el puerto 3000 con `npm run dev`.
6. En SuperAdmin, abrir FitZone Demo, sección 6, guardar con texto y módulo activados, y generar/rotar la credencial. Copiar la credencial una sola vez al entorno privado de la landing.

## Pendiente de seguridad fuera de esta fase

No se tocaron credenciales ni rutas existentes de Club/Evolution. Siguen pendientes de revisión controlada: secretos embebidos en el código, `/api/club/config` devolviendo el tenant completo, login con contraseña por defecto, webhook sin autenticación y falta de migraciones Prisma formales.
