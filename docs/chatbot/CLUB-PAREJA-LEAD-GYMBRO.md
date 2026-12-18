# Club · plan pareja y lead desde pase de amigo (Gymbro)

Fecha: 2026-12-18. Estado: implementado en local, sin deploy ni VPS.
Migración aditiva aplicada solo en la copia local `All-crmlocal-3139301239`.

## 1. Plan pareja

- Detección: cualquier `Payment` de tipo `MEMBERSHIP` cuyo `description` (nombre
  oficial del `MembershipPlan`) contenga “pareja/parejas” (`lib/couple-plan.ts`).
  No se tocó `MembershipPlan` ni sus precios.
- Al aprobar un pago de plan pareja en `/club/dashboard`:
  - Recepción debe seleccionar a la **pareja / segundo socio** con el buscador
    de socios existente (modal “Pareja del plan”); no puede ser el mismo pagador.
  - El backend exige `partnerCustomerId`; si falta o es inválido responde 400/404.
  - Se guarda `Payment.partnerCustomerId` para trazabilidad.
  - Se activa membresía a **ambos**: el pagador conserva la regla actual de
    cálculo de vencimiento; la pareja recibe `membershipActive = true` y el
    vencimiento resultante (si ya tenía uno posterior, no se le acorta).
  - Se marcan ambos como no-lead (`isLead = false`) al activarse membresía.
  - Se envía WhatsApp al pagador (incluye nombre de la pareja) y un WhatsApp
    de activación a la pareja con su fecha de vigencia.
  - Auditoría: `PAYMENT_APPROVE` incluye `isCouplePlan` y `partnerCustomerId`.
  - **Cashback se mantiene sin cambios**: sigue la regla actual (al pagador o al
    referidor si se indicó referido). No se dividió ni duplicó cashback porque no
    hay regla aprobada para eso.

## 2. Pase de amigo / Gymbro → lead en clientes

- El flujo existente de `FriendPass` (códigos `AMIGO-...`, un solo uso, se quema
  al canjear en recepción) se mantiene.
- Al canjear un pase con teléfono del amigo (`POST /api/club/passes`):
  - Se guarda/actualiza al amigo en `Customer` con su nombre y teléfono limpio
    (misma empresa), marcado como lead: `Customer.isLead = true` y
    `Customer.leadSource = 'GYMBRO'` (si ya existía un cliente con ese número no
    se duplica; si no era socio activo se marca como lead).
  - Si es nuevo, se crea también su `Wallet` con saldo `$0.00`.
  - Como el chatbot de Club busca `Customer` por `tenantId + phone` (solo
    lectura), ahora reconoce al amigo por su número (membresía inactiva / saldo
    $0.00) sin crear pagos ni socios activos.
  - Auditoría `FRIEND_PASS_REDEEM` incluye `leadCustomerId`.
  - La respuesta indica si quedó registrado como lead.

## 3. Esquema / migración

- `Customer.isLead BOOLEAN DEFAULT FALSE`, `Customer.leadSource VARCHAR(50) NULL`.
- `Payment.partnerCustomerId VARCHAR(191) NULL` + índice.
- Columnas agregadas en `prisma/sql/20261218_roles_audit.sql` (idempotentes).
  `npm run roles:migrate` aplicado en local; `npx prisma generate` ejecutado.

## 4. Qué no se cambió

- No se tocaron precios de `MembershipPlan` ni reglas de cashback existentes.
- Imágenes del chatbot: quedan pendientes/ignoradas por ahora según indicación.
- Audio: `audioEnabled` sigue apagado; no requiere proveedor nuevo mientras no
  se active.
- Landing, privacidad M3–M5 y decisiones de contenido: para después.

## 5. Pruebas

- `tests/roles/roles.test.ts` (13 pruebas): incluye detección de plan pareja.
- `npm run test:roles`: 13/13 OK.
- `npm run test:chatbot`: 21/21 OK.
- `npx tsc --noEmit`: OK.
- `npx next build`: OK.
- Verificado en base local: columnas `Customer.isLead/leadSource` y
  `Payment.partnerCustomerId` creadas.
