# Notas de reuniones · implicaciones para ALLCRM / chatbot

Fuente: `Audios reuniones/Transcripcion 2 de diciembre.txt` y
`Audios reuniones/Transcripcion 9 de diciembre.txt`.
Alcance: solo ALLCRM/chatbot/CRM. Los cambios de Landing page quedan fuera.

## 1. Alineado con lo ya implementado / decidido

- **Un cerebro conversacional con IA para WhatsApp:** en la reunión del 9 dic se
  concluye que el bot actual de cashback/calificaciones es determinista y que se
  necesita un LLM que entienda y responda. ALLCRM ya usa DeepSeek + tools.
- **WhatsApp es prioridad:** las consultas diarias (ubicación, horarios, precios,
  planes, saldo/membresía/cashback) son lo más urgente. Ya está cubierto en el
  demo con herramientas de solo lectura.
- **Un solo número / una sola instancia:** seguir usando el mismo número para
  fidelización y bot; no crear otro WhatsApp. Mantener la coordinación Club ↔ bot.
- **Privacidad como sistema obligatorio (no cookie/PDF):**
  - consentimiento explícito por uso (incluida publicidad/fotos),
  - baja/retiro con efecto en máximo 3 días y aviso a marketing,
  - responsable de privacidad y trazabilidad ante la Superintendencia,
  - no mezclar expedientes privados con la base comercial ni con otros clientes,
  - separar base privada; el chatbot no accede a expedientes.
  Esto corresponde al módulo M3–M5 pendiente en Landing (fuera de este alcance).
- **Multiempresa / franquicia:** ALLCRM debe poder crecer a otros gimnasios con
  aislamiento por empresa; no compartir contenedores/datos entre clientes.

## 2. Backlog / requerimientos nuevos detectados (no implementados aún)

1. **Pagos en línea / links de pago y activación automática**
   - Hoy no hay sistema de pagos en línea; en la reunión se propone link de pago
     (PayPal/PayPhone/tarjeta desde trimestral) y verificación del pago para
     habilitar membresía.
   - Estado: **pendiente de definición/integración**. El bot actual no inventa
     pagos ni enlaces; deriva a recepción/humano.
   - Requiere definir proveedor, cuentas autorizadas, verificación y conciliación
     antes de tocar Club/fidelización.

2. **Referidos / cashback / tarjeta de fidelización**
   - Se conversó sobre código de referido, cashback para quien refiere, pases
     Gymbro, stickers (5 stickers → 1 semana, 20 → 1 mes) y posible unificación
     en porcentajes de cashback.
   - También se planteó cómo manejar **plan pareja** (registrar a la segunda
     persona y dividir/asignar cashback).
   - Estado: **propuesta / pendiente de reglas oficiales**. NO modificar reglas de
     cashback actuales hasta que administración defina reglas exactas, casos y
     modelo de datos. Cuidado con “promoción + promoción”.

3. **Usuarios, roles y auditoría**
   - Hoy hay un solo usuario/contraseña compartido para las 3 sedes.
   - Se pide: usuarios individuales, recepción limitada a su sede y funciones,
     Admin que supervisa todo, registro de quién aprobó/hizo cada acción.
   - Estado: **planificado** (coincide con `PLAN-PRIVACIDAD-ROLES.md`); no
     implementar todavía hasta definir alcance.

4. **Monitor de recepción / dashboard**
   - Recepción debe ver primero lo que llega/viene al mostrador y no la
     configuración; evitar confusión y mostrar solo su sede.
   - Estado: mejora de UI/permisos de ALLCRM; pendiente.

5. **Registro de socios: cédula / vínculo con sistema externo**
   - Hoy se registra nombre + teléfono; se propuso pedir cédula para vincular con
     otro sistema de datos.
   - Estado: **pendiente de validar** privacidad, modelo y consentimiento.

6. **App / rutinas / bot de entrenador (futuro)**
   - App para rutinas, pagos, escaneo de máquinas; bot que conversa con el
     entrenador/guía para registrar peso/rutina/avances; notificaciones al coach.
   - También gamificación/rangos por constancia.
   - Estado: **fase futura**; no mezclar con el chatbot comercial actual.
   - Ojo: bot que “se haga pasar” por entrenador requiere reglas de identidad y
     privacidad antes de implementarse.

7. **Multicanal (Instagram/Facebook) y API oficial de WhatsApp**
   - La visión es un cerebro que atienda WhatsApp y redes; en la reunión se acordó
     **por ahora solo WhatsApp**, sin meter todavía Instagram/Facebook.
   - Se mencionó coexistencia/API oficial de WhatsApp más adelante; **no cambiar
     Evolution ni el webhook actual** por ahora.
   - Guardar audios/videos/conversaciones por cliente en la nube se planteó como
     idea del otro software; para ALLCRM rige la política de memoria 720 h,
     borrado temporal de audios y separación de expedientes privados.

## 3. Prioridad sugerida para ALLCRM

1. Mantener estable el bot de texto/WhatsApp con IA + tools y la coordinación Club.
2. Cerrar privacidad M3–M5 en Landing (fuera de ALLCRM) y el paso a `PRIVACY_HOLD`.
3. Definir con administración reglas de referidos/cashback/pareja y pagos en línea.
4. Implementar roles/usuarios por sede y auditoría en ALLCRM (fase separada).
5. Después: app/rutinas, multicanal y API oficial/coexistencia.
