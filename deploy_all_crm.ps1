$ErrorActionPreference = 'Stop'
# ./deploy_all_crm.ps1
# Clave SSH segura para este VPS
$keyDst = "$PSScriptRoot\vps-entrada\agenda_vps_nueva"
$vpsHost = "root@178.238.238.158"

Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "       Desplegando ALL-CRM al VPS         " -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan

# 1. Clonar o actualizar el repositorio en el VPS
Write-Host "`n[1/3] Sincronizando repositorio en el VPS..." -ForegroundColor Yellow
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

# 2. Las variables de entorno viven SOLO en el servidor (/root/all-crm/.env.local).
#    No se sincronizan desde local para no sobrescribir la conexión a la DB del VPS.
#    Antes de desplegar el chatbot, agregar en el VPS:
#    CHATBOT_DATABASE_URL, CHATBOT_CONVERSATION_SECRET, CHATBOT_AI_PROVIDER,
#    GROQ_API_KEY (u OPENAI_API_KEY), CHATBOT_INGRESS_TENANT_SLUGS=fitzone-demo,
#    CHATBOT_SEND_ENABLED=false (true solo cuando se pruebe envío real).
Write-Host "`n[2/3] Usando .env.local existente en el VPS (no se sobrescribe)..." -ForegroundColor Yellow

# 3. Levantar Docker
Write-Host "`n[3/3] Reconstruyendo contenedor Docker all-crm-app..." -ForegroundColor Yellow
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

& ssh -i $keyDst -o StrictHostKeyChecking=no $vpsHost ($dockerCmd -replace "`r", "")
if ($LASTEXITCODE -ne 0) { throw "Fallo reconstruyendo o migrando el chatbot en el VPS." }

Write-Host "`nDespliegue completado con éxito en el puerto 3008." -ForegroundColor Green
Write-Host "Puedes verificar en: http://178.238.238.158:3008" -ForegroundColor Green

