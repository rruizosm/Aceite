# Lanza el sync de tiendas Lidl desde tu PC.
# Pensado para una Tarea Programada SEMANAL (lunes). Ver
# scripts/README-lidl-directory-sync.md.
#
# Lee de MercaAppMobile/.env.local: EXPO_PUBLIC_SUPABASE_URL (o SUPABASE_URL),
# SUPABASE_SERVICE_ROLE y LIDL_STORES_API_KEY.

$ErrorActionPreference = 'Stop'

$repo    = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $repo '.env.local'
$logDir  = Join-Path $PSScriptRoot 'logs'
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$log = Join-Path $logDir ("lidl-directory-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))

if (-not (Test-Path $envFile)) { throw "No existe $envFile" }
$vars = @{}
foreach ($line in Get-Content $envFile) {
  $t = $line.Trim()
  if ($t -eq '' -or $t.StartsWith('#')) { continue }
  $i = $t.IndexOf('=')
  if ($i -lt 1) { continue }
  $vars[$t.Substring(0, $i).Trim()] = $t.Substring($i + 1).Trim().Trim('"')
}

$url  = $vars['SUPABASE_URL']; if (-not $url) { $url = $vars['EXPO_PUBLIC_SUPABASE_URL'] }
$role = $vars['SUPABASE_SERVICE_ROLE']
if (-not $url)  { throw "Falta SUPABASE_URL / EXPO_PUBLIC_SUPABASE_URL en .env.local" }
if (-not $role) { throw "Falta SUPABASE_SERVICE_ROLE en .env.local" }
if (-not $vars['LIDL_STORES_API_KEY']) { throw "Falta LIDL_STORES_API_KEY en .env.local" }

$env:SUPABASE_URL          = $url
$env:SUPABASE_SERVICE_ROLE = $role
$env:LIDL_STORES_API_KEY   = $vars['LIDL_STORES_API_KEY']

Set-Location $repo
"=== Tiendas Lidl $(Get-Date -Format 'u') ===" | Tee-Object -FilePath $log
& cmd.exe /d /c 'node scripts/sync-lidl-directory.mjs 2>&1' | Tee-Object -FilePath $log -Append
$code = $LASTEXITCODE
"=== fin (exit $code) $(Get-Date -Format 'u') ===" | Tee-Object -FilePath $log -Append

# Conservar solo los últimos 30 logs.
Get-ChildItem $logDir -Filter 'lidl-directory-*.log' |
  Sort-Object LastWriteTime -Descending | Select-Object -Skip 30 | Remove-Item -Force -ErrorAction SilentlyContinue

exit $code
