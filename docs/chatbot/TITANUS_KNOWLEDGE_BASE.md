# Base de conocimiento · Titanus Fitness (investigación pública)

Fecha de investigación: 2026-12-18. Documento de referencia para ALLCRM/chatbot.
No contiene credenciales ni datos de clientes. Los cambios de Landing page son un
frente separado y no se incluyen en este alcance.

## Reglas de uso en el chatbot

1. `MembershipPlan` de ALLCRM sigue siendo la **única fuente oficial** de precios,
   duración y planes activos. No copiar precios públicos a `ChatbotSettings` ni a un `.md`.
2. Horarios, excepciones y promociones informativas se cargan en `ChatbotSettings`
   de ALLCRM (o en la fuente oficial que se defina). Un `.md` nunca es fuente de horarios/precios.
3. La información general aprobada (identidad, sedes, servicios, políticas) puede
   alimentar una futura tool `consultar_informacion_general`; no debe incluir precios
   ni horarios oficiales.
4. No confirmar pagos, cuentas, QR, enlaces, descuentos, políticas ni horarios de clases
   sin validación de administración.
5. No prometer disciplinas por sede sin confirmación; no confundir que exista un
   servicio con que se conozcan sus horarios.
6. Promociones históricas no deben aparecer como vigentes.

## 1. Identidad y contacto (público)

- Nombre comercial: **Titanus Fitness** (el tenant demo se muestra como `Titanus Gym`).
- Ciudad: Loja, Ecuador.
- Sitio web: `https://www.titanusfitness.com/`.
- Facebook: Titanus Fitness.
- WhatsApp central publicado: `+593 98 523 4389`.
- Correo publicado: `titanusfitness@gmail.com`.
- Lema/etiqueta: `#YoSoyTitanus`.
- Propuesta: comunidad, disciplina, transformación física, entrenamiento acompañado,
  infraestructura/maquinaria y experiencia multisede.
- Registro empresarial público (verificar con certificado actualizado antes de usarlo
  como dato legal): razón social `TITANUS FITNESS S.A.S.`, RUC `1191795615001`,
  constituida el 11/07/2022, inicio de actividades 15/07/2022, provincia Loja,
  actividad CIIU R9311.02.

## 2. Sedes y horarios públicos

### Centro (sede principal)
- Dirección: Av. Orillas del Zamora y Segundo Puertas Moreno, Loja.
- Horario público: Lun–Vie 05:00–22:00; Sáb 08:00–17:00; Dom cerrado.
- Coincide con `ChatbotSettings` actual del demo.

### Sur
- Dirección: Av. Pío Jaramillo Alvarado y Av. Reinaldo Espinosa, frente al redondel de la UNL, Loja.
- Horario público: Lun–Vie 05:00–23:00; Sáb 08:00–17:00; Dom sin horario publicado.
- Coincide con `ChatbotSettings` actual del demo.

### Jaguares UTPL
- Nombre institucional: **Gimnasio Jaguares UTPL – Powered by TITANUS** (publicado por la UTPL).
- Ubicación: Campus UTPL, sector San Cayetano Alto, Loja.
- Oficina de inscripción: Edificio X.
- Horario publicado por la UTPL: Lun–Vie 06:00–21:00; Sáb 08:00–13:00; Dom sin horario publicado.
- Contacto institucional UTPL: Patricio Ortega, `oporteja@utpl.edu.ec`, (07) 370 1444 ext. 2648.
  (Es contacto institucional del complejo, no necesariamente administración comercial de Titanus.)
- **Cargado en el demo el 2026-12-18:** horario UTPL en `ChatbotSettings` (versión 3),
  direcciones/teléfonos de Centro, Sur y UTPL en `Branch`, e información general aprobada
  (servicios, instalaciones, beneficios, FAQ, notas) en `ChatbotSettings.generalInfo`
  para la tool `consultar_informacion_general`. Aplica solo al tenant demo; Titanus real
  sigue sin cambios. Precios siguen saliendo únicamente de `MembershipPlan`.

## 3. Servicios e instalaciones (público)

- Disciplinas anunciadas por la web general: Gimnasio/musculación (fuerza, máquinas,
  pesos libres), Bailoterapia, Calistenia y MMA.
- **Spa (confirmado por administración el 2026-12-26, solo sede Centro):** horario
  lunes a viernes 09:30–13:00 y 15:30–19:00; servicios: tratamiento facial,
  tratamientos corporales y masajes corporales. No está disponible en Sur ni UTPL.
  Cargado en `ChatbotSettings.branches` de Centro (`classes`: disciplina `Spa` con nota
  de servicios) y en `generalInfo.servicios`/`generalInfo.notas`; el seed
  `scripts/apply-chatbot-sql.ts` también quedó actualizado.
- Instalaciones mencionadas: dos pisos, equipamiento de fuerza/cardio, pesos libres,
  entrenamiento funcional mencionado en reseñas, botones de asistencia para llamar
  entrenadores, acompañamiento de entrenadores.
- Duchas: mencionadas en un directorio secundario; no confirmado por sede.
- Estacionamiento, lockers, Wi-Fi, nutricionista: no confirmados.
- **Pendiente:** confirmar qué disciplinas y servicios están disponibles en cada sede
  (no asumir que las tres tienen todo).

## 4. Precios y membresías: discrepancia a validar

`MembershipPlan` del CRM/demo es la fuente transaccional. La investigación pública
encontró referencias que no coinciden completamente:

- Web general: Individual $30; Pareja $50.
- UTPL (tarifas institucionales públicas): sesión diaria $3; mensual $25; trimestral $70;
  semestral $130; anual $240; Plan Amigos mensual (2 personas) $48; acceso a tres sedes
  mensual $35.
- Condiciones UTPL publicadas: el plan anual se describe como acceso total a las tres
  sedes; existe modalidad de $35 para tres sedes; sábados y feriados se indica acceso
  a las tres sedes (redacción ambigua: confirmar si aplica a todas las membresías).
- Beneficios publicados por UTPL: dos pases Gymbro al contratar/renovar (condiciones
  no detalladas); cartola de stickers por referidos: 5 → 7 días, 10 → 15 días, 20 → 1 mes.
- Diferencia observada en el demo: Plan de pareja en Centro/Sur figura en $55 en
  `MembershipPlan`, mientras la web general publica $50. Plan de pareja UTPL coincide en $48.
- **Acción pendiente de administración:** confirmar los 14 planes y precios vigentes,
  qué incluye cada uno, requisitos, matrícula, condiciones de acceso multisede,
  condiciones de pareja/estudiante/UNL/UTPL y vigencia de beneficios. No sobrescribir
  `MembershipPlan` automáticamente con datos públicos.
- No modificar reglas de cashback.

## 5. Promociones y campañas (históricas, no vigentes al 2026-12-18)

- Apertura Jaguares UTPL: mensualidad especial $22, del 29/09/2026 al 02/10/2026 (expirada).
- Evento mujeres en Titanus Sur: 03/10/2026, 10:00; alumnas $3, público $5 (expirado).
- Aniversario Titanus Sur: publicaciones 01–02/10/2026; sin tarifario completo.
- Horario especial feriado 02–03/11/2026: Centro y Sur 08:00–17:00, sin instructores;
  alumnos UTPL podían entrenar en Centro/Sur (histórico; ejemplo de excepción).
- No hay promoción general confirmada como vigente al 2026-12-18.

## 6. Políticas y FAQ pendientes de confirmación interna

No hay evidencia pública suficiente para confirmar: matrícula/inscripción, edad mínima,
menores, cédula/documentación, congelamiento, transferencia, reembolsos, cancelación
anticipada, pases de prueba, estacionamiento, lockers, duchas por sede, entrenamiento
personalizado como modalidad comercial, métodos de pago autorizados (efectivo,
transferencia, tarjeta, QR, enlaces) ni política de escalamiento a humanos.
La única referencia pública de pago es la sesión diaria UTPL de $3.

## 7. Mapeo técnico recomendado

| Información | Destino |
|---|---|
| Precios, duración y planes activos | `MembershipPlan` (validado por administración) |
| Horarios semanales, excepciones y promociones informativas | `ChatbotSettings` |
| Identidad, sedes, servicios, características, FAQ general | Futura `consultar_informacion_general` (fuente aprobada) |
| Promociones con descuento real | Modelo oficial de promociones en ALLCRM (pendiente definir) |
| Métodos de pago/enlaces autorizados | Configuración oficial aprobada (no inventar) |
| Políticas comerciales | Administración → fuente aprobada |
| Aviso de IA, privacidad, P01–P30 y solicitudes | Landing / módulo M3–M5 (fuera de este alcance) |

## 8. Checklist interno pendiente (administración)

- [ ] Confirmar los 14 planes del CRM y precios actuales; resolver diferencia Pareja $50 vs $55.
- [ ] Confirmar igualdad/diferencias de precios Centro vs Sur.
- [ ] Confirmar requisitos y condiciones de cada membresía.
- [ ] Confirmar métodos de pago y datos/enlaces autorizados (o indicar solo presencial).
- [ ] Confirmar qué planes permiten acceso a las tres sedes.
- [ ] **Preguntar en reunión posterior:** confirmar horarios de clases de bailoterapia, MMA y calistenia (hoy NO publicados; solo existe horario general de apertura por sede).
- [ ] **Preguntar en reunión posterior:** confirmar disponibilidad exacta de disciplinas y servicios por sede (especialmente UTPL: gimnasio, bailoterapia, calistenia, MMA). Hoy la info general solo dice que se confirme en recepción.
- [ ] Confirmar matrícula, edad mínima y documentación.
- [ ] Confirmar congelamientos, cancelaciones, reembolsos y transferencias.
- [ ] Confirmar pases Gymbro y condiciones de referidos.
- [ ] Confirmar horarios especiales de feriados y cargar excepciones en `ChatbotSettings`.
- [ ] Confirmar duchas, lockers y estacionamiento por sede.
- [ ] Obtener aviso de privacidad, responsable de datos y aviso de IA para WhatsApp.
- [ ] Obtener política oficial de atención y escalamiento a humanos.
