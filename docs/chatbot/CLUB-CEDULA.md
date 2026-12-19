# Club · captura de cédula en flujos QR (local)

Fecha: 2026-12-19. Estado: implementado en local, sin deploy ni VPS.

## Alcance
- Aplica a los flujos de **fidelización/Club** por QR de WhatsApp: membresía (`MEM`),
  consumo en barra/retail (`RET`) y calificación de personal (`EVAL`).
- Al registrarse un socio nuevo, después del **nombre** se solicita la **cédula**
  (10 dígitos). Se guarda en `Customer`: `name`, `cedula`, `phone`.
- Si un socio ya existente no tiene cédula, en su próximo escaneo QR se le pedirá
  antes de continuar el flujo; el flujo pendiente (acción + token QR) se conserva.
- Cédula se normaliza a solo dígitos; se valida formato de 10 dígitos y se evita
  duplicado dentro de la misma empresa (`@@unique([tenantId, cedula])`).
- Si la cédula es inválida se pide de nuevo; si ya pertenece a otro número se
  deriva a recepción.
- El chatbot/IA no recibe la cédula: `lookupCustomerReadOnly` no la selecciona y
  el sanitizador de auditoría redacta claves de cédula. La búsqueda de recepción
  (`/api/club/customers/search`) ahora permite buscar por cédula además de nombre
  o teléfono.

## Estados técnicos
- Nuevo token `AWAITING_CEDULA` con prefijo `CEDULA_${phone}|ACTION:...|TOKEN:...`
  (vence en 10 minutos), reconocido por el clasificador/ingress como estado de
  Club para que el bot no interfiera mientras el usuario responde la cédula.
- El interceptor QR pide primero nombre (si falta) y luego cédula; al completar
  ambos continúa con sede/planes/coach como antes.

## Migración local
- `Customer.cedula VARCHAR(20) NULL` + índice único `(tenantId, cedula)` en
  `prisma/sql/20261218_roles_audit.sql`; aplicado solo en la copia local
  `All-crmlocal-3139301239`. `npx prisma generate` ejecutado.
- Pruebas: `test:roles` 15/15, `test:chatbot` 21/21, `tsc` OK, `next build` OK.
