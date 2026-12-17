# Chatbot SaaS en ALLCRM · fase demo conectada

Rama local: `feat/chatbot-saas-demo`. Sin despliegue y sin cambios en producción.

## Qué quedó implementado

- **Plano de control en ALLCRM (tablas nuevas, sin tocar Club):**
  - `ChatbotIntegration`: una integración por empresa/instancia, `enabled=false` por defecto, canales desactivados por defecto, `activationVersion`, hash de credencial y últimos 4 caracteres.
  - `ChatbotAuditEvent`: auditoría de activación, configuración y rotación de credencial.
- **Base privada del chatbot:** `CHATBOT_DATABASE_URL` con `ChatbotSettings`. Contiene solo información operativa mínima por sede: horarios. No contiene personalidad de IA, instrucciones, servicios, beneficios, FAQ, enlaces, precios oficiales, promociones ni expedientes de privacidad.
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
- **Simulador demo:** responde precios exclusivamente desde planes oficiales de ALLCRM, horarios desde la configuración por sede y deriva privacidad o atención humana sin IA.
- **Pruebas:** `npm run test:chatbot` (6 pruebas). `npx tsc --noEmit` correcto tras `npm run generate`.

## Motor SaaS · base implementada

- Punto de decisión en `/api/club/webhook/whatsapp` **antes** de crear socio/billetera. Si la empresa/instancia no tiene el chatbot activo, Club sigue exactamente igual.
- Clasificador: comandos y estados de Club, consultas comerciales, privacidad, atención humana y multimedia no soportada.
- Puente de solo lectura con Club: reconoce `Customer` por teléfono dentro de la empresa; no crea ni modifica socios, billeteras, pagos ni evaluaciones.
- Cola persistente (`ChatbotInboundEvent`, `ChatbotBatch`, `ChatbotConversation`, `ChatbotOutbox`) con deduplicación por empresa/instancia/mensaje, debounce de texto 2.5 s, máximo 8 s, vencimiento de memoria 720 h y control `BOT` / `HUMAN` / `PRIVACY_HOLD`.
- Worker de texto (`npm run chatbot:worker` o `npm run chatbot:worker -- --once`): reclama lotes vencidos, revalida activación/versión, conversación y estado de Club antes de responder, llama al proveedor de IA configurado (si falta clave, deriva a recepción), guarda historial recortado y crea outbox idempotente.
- Proveedor temporal configurable: `CHATBOT_AI_PROVIDER=groq` con `GROQ_API_KEY` (modelo por defecto `openai/gpt-oss-120b`). Para pasar a OpenAI: `CHATBOT_AI_PROVIDER=openai` + `OPENAI_API_KEY` (sin tocar código).
- Envío real por Evolution solo con `CHATBOT_SEND_ENABLED=true`; si se activa, los fallos de red quedan `UNCERTAIN` sin reintento ciego. En la demo actual permanece apagado y las respuestas quedan en outbox `PENDING`.
- Variables nuevas: `CHATBOT_CONVERSATION_SECRET` (32+), `CHATBOT_AI_PROVIDER`, `GROQ_API_KEY`/`OPENAI_API_KEY`, `GROQ_MODEL`/`OPENAI_MODEL` (opcional), `CHATBOT_SEND_ENABLED` (por defecto apagado).

## Qué NO está todavía

- Pruebas de regresión completas del webhook original de Club con todos sus flujos simulados.
- Resumen estructurado con segunda IA y purga programada de contexto vencido.
- Audios, imágenes, estadísticas y módulo de privacidad M3–M5.
- Contenedor/servicio worker separado en Docker Compose y despliegue.
- Migraciones aplicadas a producción. Los SQL son manuales y aditivos.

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
