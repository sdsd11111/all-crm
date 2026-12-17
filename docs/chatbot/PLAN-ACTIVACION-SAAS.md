# Chatbot SaaS · activación por empresa en SuperAdmin

Estado: diseño sobre la base ya implementada en ALLCRM (`ChatbotIntegration`). No cambia el comportamiento actual.

## Regla principal

El chatbot es un módulo opcional por empresa. **Todas las empresas nuevas quedan sin chatbot por defecto** y solo SuperAdmin puede habilitarlo. No se deduce del campo `Tenant.plan` ni de `moduleMensajeria`.

## Cuándo atiende realmente el bot

El bot solo puede procesar y enviar si se cumplen todas estas condiciones:

1. La empresa está activa (`Tenant.isActive`).
2. Existe un registro `ChatbotIntegration` para esa empresa.
3. `ChatbotIntegration.enabled = true`.
4. El canal está habilitado (piloto: `textEnabled = true`).
5. La instancia de Evolution coincide exactamente y es única para esa empresa.
6. La credencial de servidor es válida para la landing (solo para administración/servidor, no para autorizar mensajes entrantes).
7. La conversación no está en atención humana, privacidad o un estado de Club.
8. `activationVersion` del trabajo pendiente coincide con la activación vigente.

Si falta cualquiera, el webhook no debe enviar nada al bot. Una empresa conocida sin chatbot conserva su flujo de Club. Una instancia ausente, desconocida o ambigua nunca autoriza al bot (no se usa el respaldo `titanus-gym` para esta decisión).

## Modelo de datos ya creado

`ChatbotIntegration`:

- `tenantId`
- `evolutionInstanceName` único
- `enabled` (por defecto `false`)
- `textEnabled`, `audioEnabled`, `imageEnabled` (por defecto `false`)
- `activationVersion`
- `apiKeyHash`, `apiKeyLast4`, `apiKeyRotatedAt`
- `activatedAt`, `activatedBy`

`ChatbotAuditEvent`: registra activación, configuración y rotación de credencial.

`ChatbotSettings` (base privada del bot): horarios, excepciones por fecha/feriado y promociones informativas por sede. No guarda precios oficiales.

## Flujo en SuperAdmin

1. La empresa debe tener configurada su instancia de Evolution en la sección de integración WhatsApp.
2. En la sección **Chatbot IA · Módulo SaaS** del detalle del tenant:
   - se muestra el estado actual;
   - se elige la instancia (debe coincidir con la de la empresa);
   - se activa el módulo y el canal de texto;
   - se guarda con confirmación y auditoría.
3. Se genera/rota la credencial de servidor para la landing. Se muestra una sola vez; en base solo queda el hash.
4. La landing de esa empresa usa su propia credencial; nunca envía un `tenantId` desde el navegador.
5. Al desactivar:
   - `enabled = false` y sube `activationVersion`;
   - el worker se detiene antes de IA y antes de enviar;
   - los trabajos pendientes se cancelan;
   - al reactivar no se reenvían mensajes antiguos.

## Vista ideal del listado de SuperAdmin

Agregar en la lista de empresas una columna/etiqueta **Chatbot** con estados claros:

- **Sin configurar**: no existe integración; equivale a apagado.
- **Desactivado**: existe integración pero `enabled=false`.
- **Activado**: `enabled=true` y al menos un canal activo.
- **Pendiente de instancia/conexión**: activado pero la instancia no está configurada o no está conectada en Evolution (verificación de solo lectura).

Filtros útiles: “Con chatbot”, “Sin chatbot”, “Activados”, “Desactivados”.

La activación técnica no crea, desconecta ni modifica instancias de Evolution; solo autoriza el uso del módulo sobre la instancia existente de la empresa.

## Decisión pendiente

Si más adelante se factura el chatbot como add-on separado, se puede separar “contratado” (permiso comercial) de “pausado” (interruptor técnico). Por ahora `enabled` cubre ambos y es suficiente para el piloto.
