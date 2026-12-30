-- Enlaces oficiales de Google Maps por sede (proporcionados por el propietario) y direcciones actualizadas.
-- Migracion aditiva e idempotente. No modifica reglas de Club.
ALTER TABLE `Branch` ADD COLUMN IF NOT EXISTS `mapUrl` VARCHAR(500) NULL;

UPDATE `Branch` b
JOIN `Tenant` t ON t.id = b.tenantId
SET
  b.mapUrl = CASE b.code
    WHEN 'UTPL' THEN 'https://maps.app.goo.gl/ciWAvxpQ1axzfEMW7'
    WHEN 'SUR' THEN 'https://maps.app.goo.gl/AxHquoHegeFF1erNA'
    WHEN 'CENTRO' THEN 'https://maps.app.goo.gl/drPRWEzszoyw3LJa7'
    ELSE b.mapUrl
  END,
  b.address = CASE b.code
    WHEN 'CENTRO' THEN 'Av. Orillas del Zamora y Segundo Puertas Moreno, Loja'
    WHEN 'SUR' THEN 'Av. Pío Jaramillo Alvarado y Av. Reinaldo Espinosa, Loja'
    WHEN 'UTPL' THEN 'Campus UTPL, sector San Cayetano Alto, Loja'
    ELSE b.address
  END
WHERE t.slug IN ('fitzone-demo', 'titanus-gym')
  AND b.code IN ('UTPL', 'SUR', 'CENTRO');
