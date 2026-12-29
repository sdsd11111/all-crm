# Arquitectura Backend — ALL-CRM / Titanus Dashboard

## Stack detectado
- **Framework:** Next.js 16 (App Router, `app/api/**/route.ts`) + TypeScript 5.
- **ORM y Bases de Datos:** Prisma 5 (`@prisma/client`) con dos esquemas independientes en MySQL/MariaDB:
  - Base principal del CRM/Club: `prisma/schema.prisma` (`lib/prisma.ts`).
  - Base aislada del Chatbot: `prisma/chatbot/schema.prisma` (`lib/generated/chatbot-client`, `lib/chatbot/db.ts`).
- **Workers:** Proceso separado `scripts/chatbot-worker.ts` (Docker service `chatbot-worker`).
- **Mensajería WhatsApp:** Evolution API (`lib/evolution.ts`, `lib/chatbot/evolution-send.ts`) y Zernio API (`lib/chatbot/zernio.ts`).
- **Pruebas:** Node test runner vía `tsx --test tests/chatbot/*.test.ts`.

## Mapa de capas
- `app/api/**`: Route Handlers HTTP (validación de entrada, autenticación/firmas webhook, respuesta JSON tipada y delegación a `lib/`).
- `lib/chatbot/**`: Lógica de dominio del chatbot (`ingress.ts`, `worker.ts`, `classifier.ts`, `ai.ts`, `tools.ts`, `guardrails.ts`, `evolution-send.ts`, `zernio.ts`, etc.).
- `lib/*.ts`: Utilidades transversales (`prisma.ts`, `audit.ts`, `cedula.ts`, `evolution.ts`).
- `scripts/**`: Workers y migraciones SQL aditivas (`chatbot-worker.ts`, `apply-chatbot-sql.ts`).

## Convenciones
- **Nombres de archivo:** `kebab-case.ts` en `lib/`, `route.ts` en `app/api/`.
- **Aislamiento multi-tenant:** Toda consulta y mutación filtra explícitamente por `tenantId` (y `instanceName` en tablas del chatbot).
- **Idempotencia y outbox:** Los mensajes entrantes se deduplican en `ChatbotInboundEvent` y los salientes se registran en `ChatbotOutbox` antes de enviarse.
- **Manejo de errores:** Todas las llamadas a APIs externas y BD usan `try/catch` con `AbortSignal.timeout(...)` en `fetch` y estado `UNCERTAIN` si el envío pudo haberse completado.
