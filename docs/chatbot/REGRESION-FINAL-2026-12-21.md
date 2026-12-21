# Regresión final · Club + chatbot (2026-12-21)

Ámbito: **local**, tenant demo `fitzone-demo` y copia local `All-crmlocal-3139301239`.
Sin deploy, sin VPS y sin tocar Titanus real (`titanus-gym` / `gym_bot`).
Los datos sintéticos de la regresión se eliminaron al terminar.

## 1. Suites automáticas

| Verificación | Resultado |
|---|---|
| `npm run test:chatbot` | **29/29 OK** |
| `npm run test:roles` | **16/16 OK** |
| `npx tsc --noEmit` | OK |
| `npx next build` (dashboard) | OK |
| Landing `node --test tests/admin.test.js` | **6/6 OK** |
| Landing `npm run build` | OK |

## 2. Regresión funcional de Club con webhook real (fetch Evolution simulado)

| # | Flujo | Resultado |
|---|---|---|
| 1 | QR `MEM` completo: nombre → cédula → selección de sede → plan → pago `MEMBERSHIP` pendiente | PASS |
| 2 | Consulta exacta de `saldo` en Club con cliente existente | PASS |
| 3 | QR `RET`: selección de sede → pago `RETAIL` pendiente | PASS |
| 4 | QR `EVAL`: sede → coach → 4 estrellas → comentario guardado en `Evaluation` | PASS |
| 5 | Plan pareja con **pareja nueva** (nombre+cédula+teléfono): crea socia, wallet $0 + cashback 50/50, 4 pases (2+2), WhatsApp a pagador y pareja | PASS |
| 6 | Plan pareja con **referido**: 100% del cashback al referidor, pareja existente, 4 pases | PASS |
| 7 | Plan normal: cashback completo al pagador y 2 pases | PASS |
| 8 | Rechazo de pago (`REJECTED`) | PASS |

Se confirmó que el chatbot activo en el demo **no intercepta** los flujos de Club:
los QR, estados pendientes y consulta de saldo siguen entrando al webhook original.

## 3. Regresión de chatbot (puntos 1–7)

Verificadas en local en las sesiones previas con datos sintéticos y limpieza posterior:

- Imágenes/videos: aviso fijo sin derivar a humano; audio con aviso propio si está apagado.
- Audio activo: `audioEnabled=true` en demo local; migración y cliente actualizados; clave Gemini validada localmente.
- Mensajes mixtos: privacidad/humano + consulta comercial en una sola respuesta.
- Privacidad 3A/3B: bloqueo de cliente con cédula, link, aceptación con reproceso del último mensaje, rechazo a `HUMAN`, baja con confirmación, anonimización/borrado y auditoría.
- Promociones: editor en landing y panel ALLCRM, anuncio único al iniciar conversación y auditoría.
- LLM2 + purga 720 h: resumen estructurado sin PII, purga física a 720:00:00 y no purga a 719:59:59.

## 4. Checklist pendiente para deploy (propietario)

- [ ] Subir/desplegar `dashboard` y `Landing page`.
- [ ] Aplicar migraciones del chatbot `0001`–`0006` (incluida `0005_privacy_consent` y `0006_conversation_summary`) y `20261218_roles_audit.sql` si faltara en la base destino.
- [ ] Aplicar `Landing page/landing_updates.sql` (columna `allcrm_synced_at`).
- [ ] Variables en ALLCRM VPS: `CHATBOT_CONVERSATION_SECRET`, `CHATBOT_PRIVACY_PORTAL_URL=https://titanusfitness.com/privacidad`, `CHATBOT_PRIVACY_ERASE_SECRET` (32+), `GEMINI_API_KEY`, `GEMINI_TRANSCRIBE_MODEL=gemini-3.5-flash-lite`, opcional `CRON_SECRET`.
- [ ] Variables en Landing: `ALLCRM_CHATBOT_URL`, `ALLCRM_CHATBOT_TOKEN`, `PRIVACY_ERASE_SECRET` (mismo valor que `CHATBOT_PRIVACY_ERASE_SECRET`).
- [ ] Reiniciar `all-crm-app` y `chatbot-worker` (`docker compose up -d --build`).
- [ ] En SuperAdmin del tenant demo, activar el checkbox **Audio** y guardar (en local ya quedó activo).
- [ ] Prueba de humo en `fitzone-demo` real (texto, audio, imagen, promoción inicial, privacidad, `/reset`).
- [ ] No activar ni modificar `titanus-gym` / `gym_bot` sin autorización expresa.

## 5. Pendientes no bloqueantes

- Horarios de clases y disciplinas por sede (punto 6 diferido: falta data oficial del gimnasio).
- Revisión legal final de la matriz de borrado de Fase 3B si administración lo considera.
- Migración/activación del chatbot en Titanus real cuando el propietario lo autorice.
