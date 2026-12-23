-- Coordenadas de sedes para calcular distancias desde la direccion del cliente.
-- Migracion aditiva e idempotente. No modifica reglas de Club.
ALTER TABLE `Branch` ADD COLUMN IF NOT EXISTS `latitude` DOUBLE NULL;
ALTER TABLE `Branch` ADD COLUMN IF NOT EXISTS `longitude` DOUBLE NULL;

-- Coordenadas oficiales de Titanus Gym (links de Google Maps proporcionados por el propietario).
-- UTPL: https://maps.app.goo.gl/pzy5jyCRCQQ3LjX86
-- SUR: https://maps.app.goo.gl/krtBr1pbDSNSGcD5A
-- CENTRO: https://maps.app.goo.gl/8wFCUTsBZrRpL4si7
UPDATE `Branch` b
JOIN `Tenant` t ON t.id = b.tenantId
SET
  b.latitude = CASE b.code
    WHEN 'UTPL' THEN -3.9848987
    WHEN 'SUR' THEN -4.0326703
    WHEN 'CENTRO' THEN -3.9937509
    ELSE b.latitude
  END,
  b.longitude = CASE b.code
    WHEN 'UTPL' THEN -79.1980288
    WHEN 'SUR' THEN -79.2025944
    WHEN 'CENTRO' THEN -79.1998474
    ELSE b.longitude
  END
WHERE t.slug IN ('fitzone-demo', 'titanus-gym')
  AND b.code IN ('UTPL', 'SUR', 'CENTRO');
