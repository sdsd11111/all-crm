# Club · plan pareja y lead desde pase de amigo (Gymbro)

Fecha: 2026-12-18 (actualizado 2026-12-21). Estado: implementado en local, sin deploy ni VPS.
Migración aditiva aplicada solo en la copia local `All-crmlocal-3139301239`.

## 1. Plan pareja

- Detección: cualquier `Payment` de tipo `MEMBERSHIP` cuyo `description` (nombre
  oficial del `MembershipPlan`) contenga “pareja/parejas” o “Amigos 2/dos personas”
  (`lib/couple-plan.ts`). No se tocó `MembershipPlan` ni sus precios.
- Al aprobar un pago de plan pareja en `/club/dashboard`:
  - Recepción debe seleccionar a la **pareja / segundo socio** existente **o crearla nueva**
    con **nombre + cédula (10 dígitos) + teléfono** desde el modal “Pareja del plan”;
    no puede ser el mismo pagador. Si la cédula/teléfono ya existe, se pide seleccionar
    al socio existente (evita duplicados).
  - El backend exige `partnerCustomerId` o los datos de la pareja nueva; si faltan o son
    inválidos responde 400/404/409.
  - Se guarda `Payment.partnerCustomerId` para trazabilidad.
  - Si la pareja es nueva: se crea `Customer` con `name`, `cedula`, `phone`, `isLead=false`
    y `Wallet` en `$0.00`; se le activa la membresía y se le envía WhatsApp de activación.
  - Se activa membresía a **ambos**: el pagador conserva la regla actual de
    cálculo de vencimiento; la pareja recibe `membershipActive = true` y el
    vencimiento resultante (si ya tenía uno posterior, no se le acorta).
  - Se marcan ambos como no-lead (`isLead = false`) al activarse membresía.
  - **Cashback:** sin referido, el cashback del plan se divide **50/50** entre pagador y
    pareja (redondeo a 2 decimales, suma exacta), se acredita a la wallet de cada uno y se
    registra movimiento `CASHBACK_EARNED` para cada socio. **Con referido**, el 100% del
    beneficio va únicamente al referidor (ni pagador ni pareja reciben cashback).
  - **Pases de amigo:** se generan 2 `FriendPass` para el pagador y 2 para la pareja (4 en total).
  - Se envía WhatsApp al pagador (incluye nombre de la pareja y su parte de cashback/pases)
    y WhatsApp de activación a la pareja con vigencia, cashback y sus 2 pases.
  - Auditoría: `PAYMENT_APPROVE` incluye `isCouplePlan`, `partnerCustomerId`, `partnerCreated`,
    `cashbackPayerAmt`, `cashbackPartnerAmt`, `cashbackReferrerAmt` y conteo de pases.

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
