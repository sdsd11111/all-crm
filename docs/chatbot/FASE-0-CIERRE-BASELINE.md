# Fase 0 · Cierre de baseline y decisiones

Fecha: 2026-12-18. Documento de trabajo local. No contiene credenciales.
Alcance: ALLCRM y chatbot. Landing page queda fuera de este frente.

## 1. Verificación local realizada

- Repo: `dashboard` (`D:\Abel paginas\Titanus gym\dashboard`), rama `main`.
- `git status`: árbol de trabajo limpio.
- `git log origin/main..HEAD`: 5 commits locales pendientes de push/deploy:
  - `03c31f5` audio de WhatsApp transcrito con Gemini y privacidad en audio
  - `52ae9a1` docs: marcar horarios de clases y disciplinas por sede para reuniones
  - `1f38334` refactor: quitar determinismo de privacidad y humano; todo lo interpreta la IA
  - `463ab22` docs: notas de reuniones y backlog ALLCRM
  - `095734b` docs: plan de implementacion de pendientes ALLCRM
- `npm run test:chatbot`: 21/21 pruebas OK.
- `npx tsc --noEmit`: sin errores.
- Sin cambios en Titanus real (`titanus-gym`), `gym_bot`, webhook ni número real.
- Sin deploy, sin push y sin acceso al VPS.

## 2. Verificación de producción (pendiente del propietario)

No se ejecutó porque requiere autorización expresa y acceso al VPS. Al desplegar,
comprobar sin exponer valores:

- [ ] Contenedores `all-crm-app` y `chatbot-worker` en `Up`.
- [ ] `CHATBOT_AI_PROVIDER=deepseek`, `DEEPSEEK_API_KEY` configurada, `GEMINI_API_KEY` configurada.
- [ ] `CHATBOT_INGRESS_TENANT_SLUGS=fitzone-demo` y `CHATBOT_SEND_ENABLED=true`.
- [ ] Única integración de chatbot activa: `fitzone-demo` / `FitZone Demo`; `titanus-gym` sin integración.
- [ ] Instancia de Evolution del demo en estado `open`; logs de app/worker sin errores.
- [ ] `audioEnabled=0` en demo hasta validar proveedor con facturación.
- [ ] Tras el deploy, repetir la regresión de humo definida en `PLAN-PRUEBAS-FUEGO.md`
      únicamente con el tenant demo.

## 3. Decisiones de negocio pendientes (administración)

Ninguna de estas decisiones se implementa en código sin definición/aprobación:

- [ ] **Pagos en línea (Fase 3):** proveedor autorizado (PayPal / PayPhone / tarjeta u otro),
      cuentas, moneda USD, métodos permitidos por plan (reunión propuso tarjeta desde
      trimestral), si el pago verificado crea `Payment` `APPROVED` y activa membresía/
      cashback con las reglas actuales o si requiere aprobación de recepción.
- [ ] **Referidos / cashback / pareja / Gymbro (Fase 4):** matriz oficial de reglas:
      código de referido, acreditación única, cashback para referidor/referido, plan pareja
      y división de cashback, pases Gymbro, stickers vs. porcentaje, prevención de
      acumulación de promociones. No modificar reglas actuales de cashback hasta aprobar.
- [ ] **Roles y login individual (Fase 2):** autorización explícita para implementar
      usuarios por sede/recepción, permisos en servidor, auditoría y monitor de recepción.
      Definir si recepción/entrenador tienen login individual y qué módulos operan.
      Migrar la cuenta actual de `titanus-gym` a Admin sin romper acceso.
- [ ] **Horarios de clases y disciplinas por sede:** datos oficiales para cargar en
      `ChatbotSettings.generalInfo` (hoy no publicados; no inventar).
- [x] **Audio (Fase 1):** clave Gemini validada localmente el 2026-12-19 (texto y audio);
      modelo por defecto `gemini-3.5-flash-lite`. Pendiente deploy, activar `audioEnabled=1`
      solo en demo y probar con nota de voz real.
- [ ] **Métodos de pago/enlaces autorizados y políticas comerciales:** necesarios para
      que el bot pueda informar sin derivar a humano.
- [ ] **Promociones oficiales con modelo propio:** definir fuente/reglas antes de exponer
      descuentos en API/panel; `MembershipPlan` sigue siendo la única fuente de precios.

## 4. Estado del bot al cierre de Fase 0 (local)

- IA con tools + información general + audio (flag apagado en demo) + `/reset` determinista
  + privacidad por tool + guardrails. Sin determinismo de intención en lenguaje natural.
- Texto: activo en demo (tras deploy de commits pendientes).
- Audio: código listo; clave Gemini validada localmente; `audioEnabled=0` en demo hasta deploy y prueba real.
- Fase 2/3/4: no iniciadas; requieren autorización/decisiones de la sección 3.
- Documentación del `README` del chatbot corregida para reflejar el estado real.

## 5. Criterio de salida

- [x] Baseline local reproducido y documentado (tests, tsc, git).
- [x] Decisiones pendientes registradas en este documento.
- [ ] Deploy verificado por el propietario (fuera de este chat).
- [ ] Siguiente fase indicada por el propietario tras cerrar las decisiones aplicables.
