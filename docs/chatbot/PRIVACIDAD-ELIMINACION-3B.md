# Privacidad · Fase 3B: eliminación/anonimización al confirmar la baja

Fecha: 2026-12-21. Implementado en local, sin deploy ni VPS.

## 1. Base legal revisada (Ecuador)

- **LOPDP art. 15:** derecho de eliminación; el responsable debe eliminar, hacer ilegible o dejar irreconocible de forma definitiva y segura los datos personales, en un plazo de 15 días desde la solicitud, de forma gratuita.
- **LOPDP art. 18:** excepciones cuando los datos son necesarios para cumplir una obligación legal o contractual, una orden judicial, o para la formulación/ejercicio/defensa de reclamaciones.
- **Reglamento General LOPDP arts. 8–11:** conservación limitada; una vez cumplida la finalidad se elimina, bloquea o anonimiza, salvo obligación legal o causa legítima.
- **Resolución SPDP-SPD-2025-0030-R art. 20 y 23:** constancia de eliminación y notificación a encargados/terceros para que eliminen los datos.

Conclusión aplicada: se elimina/anonimiza todo lo que no tiene obligación de conservación (chatbot, consentimiento, constancias de la landing, datos personales del cliente) y se conservan **anonimizados** los registros contables/financieros y la auditoría mínima.

## 2. Matriz aplicada al confirmar la baja ("SÍ")

| Dato / sistema | Acción | Detalle |
|---|---|---|
| Chatbot `ChatbotPrivacyNotice` | **Eliminado** | Se borra la fila (token hash, estado, mensaje pendiente). El enlace antiguo deja de funcionar. |
| Chatbot `ChatbotConversation` | **Anonimizado** | Historial `[]`, `controlMode=PRIVACY_HOLD`, `remoteJid` reemplazado por `deleted:<hash>`, sin vencimiento ni última entrada comercial. Se conserva solo la clave HMAC para bloquear el número. |
| Chatbot `ChatbotInboundEvent` | **Texto eliminado** | Se conserva la clave técnica de deduplicación (`messageId`) con `text=null`. |
| Chatbot `ChatbotOutbox` | **Eliminado** | Se borran mensajes previos (link, confirmaciones, respuestas). Solo queda el mensaje final de confirmación de baja. |
| Chatbot `ChatbotBatch` | **Eliminado** | Lo borra el worker al cerrar el turno. |
| `Customer.name` | **Anonimizado** | `Cliente eliminado`. |
| `Customer.phone` | **Anonimizado** | `deleted:<customerId>` (ya no se puede buscar por el número original). |
| `Customer.cedula` | **Eliminada** | `NULL`. |
| `Customer.membershipActive / membershipExpiry / isLead / leadSource` | **Limpiados** | Inactivo, sin vencimiento, no lead, sin fuente. |
| `WalletTransaction.description` | **Anonimizado** | Se reemplaza por texto genérico (puede contener nombres). Saldos/montos se conservan en el registro anónimo. |
| `Evaluation.comment` | **Eliminado** | Comentarios personales pasan a `NULL`. |
| `QrToken` pendientes con el teléfono | **Eliminados** | Tokens `NAME_/CEDULA_/...` que embebían el número. |
| `Payment`, `Wallet`, `WalletTransaction` (montos), `FriendPass`, `AuditLog` | **Conservados anonimizados** | Obligación legal/contable y defensa de reclamaciones; quedan vinculados al `Customer` anónimo. |
| Landing `privacy_notice_responses` | **Eliminado vía API interna** | ALLCRM llama `DELETE /api/privacy-portal` con `Authorization: Bearer <PRIVACY_ERASE_SECRET>` y `{tenantId, customerId}`. |
| Auditoría | **Evento** | `AuditLog` `PRIVACY_DELETION_COMPLETED` con fecha, referencia, categorías borradas y resumen de erasure, **sin nombre/teléfono/cédula**. |

## 3. Variables de entorno necesarias para el borrado en landing

- ALLCRM: `CHATBOT_PRIVACY_ERASE_SECRET` (32+ caracteres).
- Landing: `PRIVACY_ERASE_SECRET` con el mismo valor.
- ALLCRM ya usa `CHATBOT_PRIVACY_PORTAL_URL` para derivar el origen y llamar a `/api/privacy-portal`.
- Si faltan, el borrado de landing se omite y queda registrado en auditoría como `landingStatus: skipped_not_configured`; el resto de la baja sí se ejecuta.

## 4. Pruebas

- Prueba local con `fitzone-demo`: cliente con cédula bloqueado por privacidad → acepta → se reprocesa el último mensaje → pide baja → confirma SÍ → Customer anonimizado, aviso/outbox borrados, conversación en `PRIVACY_HOLD`, auditoría `PRIVACY_DELETION_COMPLETED`.
- `npm run test:chatbot` 25/25, `test:roles` 15/15, `tsc --noEmit` OK, landing `tests/admin.test.js` OK.
