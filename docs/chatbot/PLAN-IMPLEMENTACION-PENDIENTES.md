# Plan de implementación · pendientes ALLCRM / chatbot

Fecha: 2026-12-18. Documento para continuar en otro chat.
No contiene credenciales. Alcance: **ALLCRM y chatbot**. Los cambios de
**Landing page** (incluido M3–M5 completo) son frente separado y no se implementan aquí.

## 1. Estado de partida

- Producción ALLCRM: último deploy verificado `cf75bee` (verificar `git log` del VPS antes de iniciar).
- Commits locales pendientes de push/deploy: `03c31f5` (audio + limpieza privacidad),
  `52ae9a1` (docs), `1f38334` (sin determinismo en lenguaje natural), `463ab22` (notas reuniones)
  y este documento.
- Bot en demo (`fitzone-demo`, mostrado como `Titanus Gym`) con `DeepSeek` activo,
  10 tools, información general, planes/sedes/horarios, membresía/saldo/cashback,
  privacidad por tools (`derivar_privacidad`), humano (`derivar_humano`), `/reset`
  determinista, guardrails y coordinación Club.
- Audio: código listo en `03c31f5` (marca técnica en lote → descarga de Evolution →
  transcripción Gemini → borrado temporal → turno normal). Estado 2026-12-19:
  - clave Gemini validada localmente (texto y audio corto OK);
  - default `GEMINI_TRANSCRIBE_MODEL=gemini-3.5-flash-lite` (`gemini-2.5-flash` da 404 con claves nuevas);
  - `audioEnabled=0` en demo; pendiente deploy, activar flag solo para `fitzone-demo` y prueba con nota de voz real.
- Pendientes de contenido para el bot (no bloquean código): horarios de clases y
  disponibilidad de disciplinas por sede (documentados en `TITANUS_KNOWLEDGE_BASE.md`
  para preguntar en reunión); pagos/políticas → derivar a humano.

## 2. Reglas que no se deben romper

- Trabajar primero en local; **el propietario hace push/deploy**. No tocar VPS sin autorización expresa.
- Probar chatbot solo en `fitzone-demo`; **no tocar Titanus real** (`gym_bot`, webhook, número).
- Un solo webhook `/api/club/webhook/whatsapp`, un bot, una instancia; no crear otra instancia.
- No copiar/duplicar el controlador de Club (`MEM`/`RET`/`EVAL`, QR, estados pendientes);
  coordinar por turnos y no escribir Club desde el chatbot.
- `MembershipPlan` es la única fuente de precios oficiales. No copiar precios de la web a configuración.
- No modificar reglas de cashback sin especificación aprobada de administración.
- No meter credenciales en código, docs ni chat; rotar claves expuestas.
- Privacidad: el chatbot no accede a expedientes; `PRIVACY_HOLD` no se sale con `/reset`.
- El lenguaje natural (comercial, privacidad, baja, humano) lo interpreta la IA con tools;
  no agregar filtros deterministas de intención. Solo quedan puertas técnicas: `/reset`,
  Club/QR/estados, canal multimedia/audio, dedup y guardrails.
- No inventar pagos, enlaces, cuentas, descuentos, políticas ni promociones.

## 3. Fases priorizadas

### Fase 0 · Cierre de baseline y decisiones (rápida)

Objetivo: dejar producción al día y cerrar decisiones de negocio que bloquean código.

Tareas:
1. Propietario: push/deploy de commits pendientes (`03c31f5`…`463ab22` + este doc).
2. Verificar en producción: `PROVIDER=deepseek`, `DEEPSEEK_KEY=SET`, `GEMINI_KEY=SET`,
   worker/app `Up`, instancias demo `open`, logs sin errores.
3. Definir con administración:
   - proveedor de pagos en línea y condiciones (PayPal / PayPhone / tarjeta);
   - reglas exactas de referidos, cashback, pareja y stickers/Gymbro;
   - si se autoriza login individual de empleados/recepción (roles);
   - horarios de clases y disciplinas por sede (cargar en general info/ChatbotSettings cuando existan).
4. Para audio: conseguir key válida con facturación (Gemini/OpenAI/Groq) o aprobar STT alternativo.

Aceptación: deploy verificado, decisiones registradas en docs, sin tocar Titanus real.

### Fase 1 · Completar audio real (depende de key válida)

Objetivo: que una nota de voz de WhatsApp se transcriba y el bot conteste.

Tareas:
1. `lib/chatbot/audio.ts` ya implementado (marcador, descarga Evolution, Gemini inline,
   límite de tamaño, SIN_AUDIO, borrado temporal en memoria). Revisar si el proveedor
   elegido requiere otro formato (OGG/Opus, MP3, etc.).
2. Activar `ChatbotIntegration.audioEnabled=1` solo para `fitzone-demo` tras probar key.
3. Probar en demo con nota de voz real: consulta comercial, privacidad (“retiren mi foto”)
   y audio ilegible; verificar:
   - no se guarda base64/audio en DB ni logs;
   - transcripción se procesa como turno normal;
   - privacidad detectada por la IA vía tool → `PRIVACY_HOLD`;
   - fallo de transcripción → acuse y `HUMAN`;
   - no rompe Club/QR.
4. SuperAdmin: a futuro exponer `audioEnabled` en UI si se autoriza; por ahora solo DB/demo.

Aceptación: audio responde correctamente, sin archivos temporales ni regresión de texto/Club.
Riesgo: coste/latencia/privacidad del proveedor; mantener feature flag apagado por defecto.

### Fase 2 · Roles, permisos y auditoría + monitor de recepción

**Estado 2026-12-18: implementado en local, sin deploy (ver `FASE-2-ROLES-AUDITORIA.md`).**
Alcance aprobado: solo Admin del gimnasio (`OWNER`/`ADMIN`) y usuario operativo
(`MANAGER` vinculado a Staff con `username` sin email) con login único `/login`,
sedes vía `StaffBranch`, permisos en servidor, auditoría `AuditLog`,
`/club/usuarios` (nombre autocompletado del personal, usuario/contraseña
generables), `/club/auditoria` y monitor de recepción operativo sin privacidad ni
chatbot. Módulos por usuario (`dashboard`, `evaluaciones`, `billetera`) y
solicitudes pendientes arriba en dashboard. Pruebas: `test:roles` 14/14,
`test:chatbot` 21/21, `tsc` OK, `next build`
OK. Migración local aplicada solo en `All-crmlocal-3139301239`; pendiente deploy
autorizado.

Objetivo: operar con usuarios individuales, sede acotada y trazabilidad.
**Requiere autorización explícita del propietario** (antes dijo roles solo planificados;
la reunión del 9 dic pide usuarios por sede/recepción y auditoría).

Tareas:
1. Diseñar modelo de acceso:
   - SuperAdmin (SaaS), Admin del gimnasio (todas las sedes), Encargado de sede (solo sus sedes);
   - personal de recepción/entrenador si se autoriza (login individual + rol + sedes);
   - sesiones/tokens con rol y sedes; revalidar `isActive`.
2. Implementar permisos en servidor en APIs administrativas (no solo ocultar botones):
   - configuración global solo Admin/SuperAdmin;
   - podio/evaluaciones/operación por sede según rol;
   - auditoría de aprobaciones, cambios de planes/configuración y acciones sensibles.
3. Monitor de recepción: mostrar primero solicitudes/entradas del día de su sede;
   ocultar configuración; filtrar por sede; no exponer expedientes privados M3–M5
   (esos tendrán roles propios de privacidad en Landing).
4. Migrar cuenta actual de Titanus (cuando se autorice) a Admin sin romper acceso.

Aceptación: pruebas de autorización por rol/sede (denegar por defecto), auditoría sin
contenido sensible, recepción no ve otra sede ni configuración. Regresión Club intacta.

### Fase 3 · Pagos en línea / links de pago y verificación

Objetivo: permitir pago de membresía desde un enlace y habilitar el flujo según verificación.
**Requiere decisión de proveedor y reglas de aprobación.**

Tareas:
1. Definir proveedor (PayPal / PayPhone / pasarela local), credenciales solo en `.env.local`,
   moneda USD, métodos permitidos desde qué plan (reunión: tarjeta desde trimestral; confirmar).
2. Diseño seguro:
   - no almacenar datos de tarjeta; usar checkout hospedado del proveedor;
   - crear orden/intento de pago con `tenantId`, `customerId`, `planId`, monto oficial
     tomado de `MembershipPlan` (snapshot al crear), moneda e idempotencia;
   - webhook/verificación del proveedor con firma/consulta de estado; nunca confiar solo en captura;
   - conciliación: si verificación falla o es ambigua, queda pendiente y deriva a recepción/humano;
   - definir si pago verificado crea `Payment` `APPROVED` y activa membresía/cashback
     con las reglas actuales o si requiere aprobación de recepción. **No cambiar cashback**
     sin aprobación.
   - auditoría de quién/cuándo/qué pago se verificó.
3. Integración bot (si se autoriza): tool `generar_link_pago` o enlace solo cuando
   plan/sede/precio estén confirmados; guardrails para no inventar links; si no hay
   proveedor disponible, derivar a recepción.
4. Pruebas: pago aprobado, fallido, pendiente, duplicado/idempotente, manipulación de
   monto/plan, plan/sede inválido, caída del proveedor, reintento de webhook.

Aceptación: pago verificado activa/registra correctamente sin doble aprobación; ningún
enlace/monto inventado; Payment/cashback/Club sin duplicados; todo auditable.

### Fase 4 · Referidos, cashback, plan pareja y Gymbro/stickers

**Estado 2026-12-18 (parcial, local):** se implementó el flujo de **plan pareja**
(aprobación con búsqueda del segundo socio, activación y notificación a ambos,
`Payment.partnerCustomerId`) y el registro del amigo de **pase Gymbro como lead**
en `Customer` (`isLead`, `leadSource='GYMBRO'`, wallet $0) para que el chatbot lo
reconozca; ver `CLUB-PAREJA-LEAD-GYMBRO.md`. Cashback existente y stickers/pases
por plan siguen pendientes de reglas oficiales aprobadas. Imágenes del chatbot
quedan ignoradas por ahora (audio apagado sin costo).

Objetivo: implementar fidelización ampliada según reglas oficiales.
**No iniciar código de reglas hasta matriz aprobada por administración.**

Tareas:
1. Matriz de reglas (documento aprobado):
   - código de referido por socio, quién lo genera, cómo se comparte, cuándo se acredita;
   - cashback/beneficio para el referidor y/o referido; única fuente de verdad;
   - plan pareja: registro de segunda persona, vínculo, vencimiento, asignación/división
     de cashback y notificaciones;
   - pases Gymbro (cantidad por plan/renovación, vencimiento, transferibilidad);
   - tarjeta de stickers vs. cashback (la reunión propuso unificar en porcentajes;
     definir y evitar “promoción + promoción”).
2. Diseño de datos aditivo (sin romper Club):
   - tablas/campos de referidos, eventos/ledger, relación plan pareja y auditoría;
   - migraciones SQL idempotentes y respaldo previo;
   - no modificar reglas existentes de cashback hasta migración/validación.
3. Implementación y pruebas:
   - acreditación única por referido (idempotencia, antiduplicados, reversos);
   - expiración/vencimiento coherente con membresía y regla de 30 días de cashback;
   - pruebas de aislamiento por tenant/sede y de no doble acreditación;
   - actualizar SuperAdmin/panel y, si aplica, tools del bot para consultar código de referido
     (solo lectura hasta validar).
4. Cuidado con reglas de negocio: si un plan ya tiene promoción, no acumular otra sin regla.

Aceptación: matriz de casos aprobada, pruebas de ledger/idempotencia/aislamiento,
cálculos revisados por administración, Club/cashback existente sin regresiones.

### Fase 5 · Registro con cédula / vínculo sistema externo (si se aprueba)

**Estado 2026-12-19 (parcial, local):** captura de cédula implementada en los flujos QR de Club (`MEM`/`RET`/`EVAL`) tras el nombre, guardada en `Customer.cedula` con nombre+teléfono y duplicado por empresa; no expuesta al chatbot/IA. Ver `CLUB-CEDULA.md`. Queda pendiente el vínculo con sistema contable/externo y validaciones/consentimiento formales.

Objetivo: evaluar añadir cédula al registro de socios y vincular con sistema contable/externo.
Tareas: evaluar necesidad real, privacidad (base legal/consentimiento), formato/validación,
deduplicación, almacenamiento separado, API de integración; no implementar sin definición.
Aceptación: documento de decisión + pruebas de privacidad antes de tocar producción.

### Fase 6 · Otros pendientes técnicos del plan

1. **LLM2 / resumen estructurado post-envío y purga física 720 h:**
   - definir resumen mínimo sin contenido sensible (tema, sede, plan consultado, opciones,
     elección explícita, pregunta pendiente);
   - purga programada supervisada de conversaciones vencidas; no aplicar a expedientes/colas/auditoría;
   - pruebas con reloj simulado 719:59:59 y 720:00:00.
2. **Multicanal (Instagram/Facebook) y API oficial/coexistencias:** fase futura;
   ahora solo WhatsApp con Evolution; no cambiar webhook/instancia sin plan de migración.
3. **App/rutinas/bot de entrenador/gamificación:** fase futura; requiere diseño de
   identidad (no hacerse pasar por entrenador sin reglas), datos de salud/privacidad y app.
4. **Privacidad M3–M5 en Landing (frente separado):** avisos versionados, autorizaciones
   P01–P30, solicitudes/retiros/evidencias, base privada separada, roles de privacidad.
   ALLCRM solo debe seguir sin acceder a expedientes y derivando correctamente.
   **Estado 2026-12-19 (MVP local, sin deploy):** aviso de privacidad por WhatsApp con enlace
   personalizado `/privacidad?t=<token>` enviado una sola vez a `Customer` existentes
   (`ChatbotPrivacyNotice` en ALLCRM; constancia en `privacy_notice_responses` de la landing).
   Pendiente: aplicar SQL, activar `CHATBOT_PRIVACY_PORTAL_URL`, deploy y M3–M5 completo
   (formulario de primer ingreso/footer, usos por persona, retiros y evidencias).

## 4. Orden recomendado

1. Fase 0 (deploy baseline + decisiones).
2. Fase 1 (audio) si ya hay key válida; si no, dejar flag apagado.
3. Fase 2 (roles/auditoría/monitor) cuando el propietario lo autorice.
4. Fase 3 (pagos) y Fase 4 (referidos/cashback/pareja) con reglas aprobadas; coordinar
   ambas porque comparten Payment/cashback.
5. Fase 5 y Fase 6 según prioridad; Landing M3–M5 en paralelo fuera de ALLCRM.

## 5. Prompt listo para el siguiente chat

Copiar y pegar:

```
Continúa el desarrollo de ALLCRM (D:\Abel paginas\Titanus gym\dashboard) y su chatbot SaaS.
Lee primero:
- HANDOFF-CHATBOT-ALLCRM.md
- dashboard/docs/chatbot/PLAN-IMPLEMENTACION-PENDIENTES.md
- dashboard/docs/chatbot/NOTAS-REUNIONES-ALLCRM.md
- dashboard/docs/chatbot/TITANUS_KNOWLEDGE_BASE.md
- Landing page/chatbot titanus/PLAN-ALL.md (prioridad donde aplique)

Reglas: trabajar en local; el propietario hace push/deploy (no tocar VPS sin autorización);
probar chatbot solo en tenant fitzone-demo; NO tocar Titanus real ni gym_bot ni webhook;
un solo webhook/instancia; no duplicar MembershipPlan; no modificar cashback sin reglas
aprobadas; no credenciales en código/docs; sin determinismo para lenguaje natural
(la IA interpreta intención con tools); mantener aislamiento multiempresa y privacidad.
Los cambios de Landing page NO se tocan en este chat.

Objetivo de esta sesión: ejecutar la siguiente fase del plan que indique el propietario
(empezar por Fase 0: verificar deploy baseline y decisiones; luego Fase 2, 3 o 4 según prioridad).
Antes de codificar: revisar git status/log, tests (`npm run test:chatbot`) y `npx tsc --noEmit`.
Implementar con pruebas, actualizar docs/HANDOFF, y no hacer deploy.
```
