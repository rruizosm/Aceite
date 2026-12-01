# Registra la tarea de Windows "QueFalta - GSC semanal" (lunes 09:00).
# Uso: .\register-gsc-task.ps1 -KeyFile C:\ruta\gsc-service-account.json [-Site sc-domain:quefalta.es]
param(
  [Parameter(Mandatory)][string]$KeyFile,
  [string]$Site = 'sc-domain:quefalta.es'
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $KeyFile)) { throw "No existe $KeyFile" }
$node = (Get-Command node).Source
$script = Join-Path $PSScriptRoot 'gsc-weekly.mjs'
$log = Join-Path $PSScriptRoot 'logs\gsc-weekly.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null

$cmd = "set GSC_KEY_FILE=$KeyFile&& set GSC_SITE=$Site&& `"$node`" `"$script`" >> `"$log`" 2>&1"
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/d /c $cmd"
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At 9:00
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName 'QueFalta - GSC semanal' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "Tarea creada. Prueba: Start-ScheduledTask 'QueFalta - GSC semanal'; log en $log"
