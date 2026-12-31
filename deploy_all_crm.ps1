$ErrorActionPreference = 'Stop'
# ./deploy_all_crm.ps1
# Clave SSH segura para este VPS
$keyDst = "$PSScriptRoot\vps-entrada\agenda_vps_nueva"
$vpsHost = "root@178.238.238.158"

function Get-RequiredLocalEnvValue {
  param([string]$Name)
  $pattern = '^\s*' + [regex]::Escape($Name) + '\s*='
  $candidates = @(
    (Join-Path $PSScriptRoot '.env.local'),
    (Join-Path $PSScriptRoot 'vps-entrada\deploy.env.local')
  )
  foreach ($path in $candidates) {
    if (Test-Path $path) {
      $line = Get-Content $path | Where-Object { $_ -match $pattern } | Select-Object -Last 1
      if ($line) {
        $value = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")
        if ($value) { return $value }
      }
    }
  }
  $fromEnv = [Environment]::GetEnvironmentVariable($Name)
  if ($fromEnv) { return $fromEnv.Trim() }
  throw "Falta $Name en dashboard/.env.local, vps-entrada/deploy.env.local o variable de entorno."
}

$portalUrl = 'https://www.titanusfitness.com/privacidad'
$eraseSecret = Get-RequiredLocalEnvValue -Name 'CHATBOT_PRIVACY_ERASE_SECRET'
if ($eraseSecret.Length -lt 32 -or $eraseSecret -notmatch '^[A-Za-z0-9_\-]+$') {
  throw 'CHATBOT_PRIVACY_ERASE_SECRET debe tener 32+ caracteres y solo letras/números/_-'
}
$zernioApiKey = Get-RequiredLocalEnvValue -Name 'ZERNIO_API_KEY'
$zernioAccountId = Get-RequiredLocalEnvValue -Name 'ZERNIO_ACCOUNT_ID'
$zernioProfileId = Get-RequiredLocalEnvValue -Name 'ZERNIO_PROFILE_ID'
$zernioWebhookSecret = Get-RequiredLocalEnvValue -Name 'ZERNIO_WEBHOOK_SECRET'
$zernioWhatsAppPhone = Get-RequiredLocalEnvValue -Name 'ZERNIO_WHATSAPP_PHONE'
$zernioAllowedPhones = '593983776219,593986962872,593992498018,593991594966,593985234389'

Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "       Desplegando ALL-CRM al VPS         " -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan

# 1. Clonar o actualizar el repositorio en el VPS
Write-Host "`n[1/4] Sincronizando repositorio en el VPS..." -ForegroundColor Yellow
$remoteGitCmd = @'
if [ ! -d "/root/all-crm/.git" ]; then
    echo "Carpeta no inicializada como git. Limpiando y clonando de nuevo..."
    rm -rf /root/all-crm
    git clone git@github-all-crm:sdsd11111/all-crm.git /root/all-crm
fi

cd /root/all-crm
echo "Sincronizando con rama main..."
git stash
git pull origin main
'@

& ssh -i $keyDst -o StrictHostKeyChecking=no $vpsHost ($remoteGitCmd -replace "`r", "")
if ($LASTEXITCODE -ne 0) { throw "Fallo sincronizando el repositorio en el VPS (SSH/git)." }

# 2. Actualizar en el VPS las variables de privacidad nuevas (sin tocar el resto de .env.local).
#    El secreto se lee de dashboard/.env.local (ignorado por git) o de la variable de entorno.
Write-Host "`n[2/4] Actualizando variables de privacidad en .env.local del VPS..." -ForegroundColor Yellow
$remoteEnvScript = @'
set -e
ENV_FILE="/root/all-crm/.env.local"
mkdir -p /root/all-crm
touch "$ENV_FILE"
upsert_env() {
  local key="$1"
  local value="$2"
  if grep -q "^${key}=" "$ENV_FILE"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
  else
    printf '\n%s=%s\n' "$key" "$value" >> "$ENV_FILE"
  fi
}
upsert_env "CHATBOT_PRIVACY_PORTAL_URL" "__PORTAL_URL__"
upsert_env "CHATBOT_PRIVACY_ERASE_SECRET" "__ERASE_SECRET__"
upsert_env "CHATBOT_INGRESS_TENANT_SLUGS" "__TENANT_SLUGS__"
upsert_env "CHATBOT_SEND_ENABLED" "true"
upsert_env "ZERNIO_API_KEY" "__ZERNIO_API_KEY__"
upsert_env "ZERNIO_ACCOUNT_ID" "__ZERNIO_ACCOUNT_ID__"
upsert_env "ZERNIO_PROFILE_ID" "__ZERNIO_PROFILE_ID__"
upsert_env "ZERNIO_WEBHOOK_SECRET" "__ZERNIO_WEBHOOK_SECRET__"
upsert_env "ZERNIO_WHATSAPP_PHONE" "__ZERNIO_WHATSAPP_PHONE__"
upsert_env "ZERNIO_ALLOWED_PHONES" "__ZERNIO_ALLOWED_PHONES__"
echo "Variables de privacidad, allowlist y Zernio verificadas en .env.local del VPS."
'@
$remoteEnvScript = $remoteEnvScript.Replace('__PORTAL_URL__', $portalUrl).Replace('__ERASE_SECRET__', $eraseSecret).Replace('__TENANT_SLUGS__', 'titanus-gym,fitzone-demo').Replace('__ZERNIO_API_KEY__', $zernioApiKey).Replace('__ZERNIO_ACCOUNT_ID__', $zernioAccountId).Replace('__ZERNIO_PROFILE_ID__', $zernioProfileId).Replace('__ZERNIO_WEBHOOK_SECRET__', $zernioWebhookSecret).Replace('__ZERNIO_ALLOWED_PHONES__', $zernioAllowedPhones)
$remoteEnvScript = $remoteEnvScript.Replace('__PORTAL_URL__', $portalUrl).Replace('__ERASE_SECRET__', $eraseSecret).Replace('__TENANT_SLUGS__', 'titanus-gym,fitzone-demo').Replace('__ZERNIO_API_KEY__', $zernioApiKey).Replace('__ZERNIO_ACCOUNT_ID__', $zernioAccountId).Replace('__ZERNIO_PROFILE_ID__', $zernioProfileId).Replace('__ZERNIO_WEBHOOK_SECRET__', $zernioWebhookSecret).Replace('__ZERNIO_WHATSAPP_PHONE__', $zernioWhatsAppPhone).Replace('__ZERNIO_ALLOWED_PHONES__', $zernioAllowedPhones)
($remoteEnvScript -replace "`r", "") | & ssh -i $keyDst -o StrictHostKeyChecking=no $vpsHost "bash -s"
if ($LASTEXITCODE -ne 0) { throw "Fallo actualizando .env.local en el VPS." }

# 3. Levantar Docker, aplicar SQL y reiniciar worker
Write-Host "`n[3/4] Reconstruyendo contenedores Docker..." -ForegroundColor Yellow
$dockerCmd = @'
set -e
cd /root/all-crm
docker compose up -d --build
echo ""
echo "Aplicando/verificando tablas del chatbot (aditivo, no borra datos)..."
docker compose exec -T chatbot-worker ./node_modules/.bin/tsx scripts/apply-chatbot-sql.ts
docker compose restart chatbot-worker
echo ""
echo "Estado de contenedores:"
docker ps --filter "name=all-crm-app" --filter "name=all-crm-chatbot-worker"
'@

($dockerCmd -replace "`r", "") | & ssh -i $keyDst -o StrictHostKeyChecking=no $vpsHost "bash -s"
if ($LASTEXITCODE -ne 0) { throw "Fallo reconstruyendo o migrando el chatbot en el VPS." }

# 4. Aplicar migraciones de la landing en su base de datos (si existe la carpeta hermana).
$landingMigrate = Join-Path (Split-Path $PSScriptRoot -Parent) 'Landing page\scripts\apply-landing-sql.mjs'
if (Test-Path $landingMigrate) {
  Write-Host "`n[4/4] Aplicando migraciones SQL de la landing..." -ForegroundColor Yellow
  & node $landingMigrate
  if ($LASTEXITCODE -ne 0) { throw "Fallo aplicando landing_updates.sql en la base de la landing." }
  Write-Host "`n[5/5] Verificación de variables, base de landing y contenedores completada." -ForegroundColor Yellow
} else {
  Write-Host "`n[4/4] Verificación de variables y contenedores completada (script de landing no encontrado)." -ForegroundColor Yellow
}
Write-Host "`nDespliegue completado con éxito en el puerto 3008." -ForegroundColor Green
Write-Host "Puedes verificar en: http://178.238.238.158:3008" -ForegroundColor Green
