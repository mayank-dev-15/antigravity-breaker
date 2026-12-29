# MAYANK Antigravity · Uninstall (complete restore to original state)

$ErrorActionPreference = 'Continue'
try { $PSNativeCommandUseErrorActionPreference = $false } catch {}
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
try { chcp 65001 > $null 2>&1 } catch {}

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

Write-Host '==============================================' -ForegroundColor Yellow
Write-Host '  MAYANK Antigravity · Uninstall' -ForegroundColor Yellow
Write-Host '==============================================' -ForegroundColor Yellow
Write-Host ''

function Pause-IfInteractive($msg = 'Press Enter to exit') {
  try { if ([Console]::IsInputRedirected) { return }; Read-Host $msg } catch {}
}
function Confirm-OrProceed($msg) {
  # In non-interactive mode, Read-Host returns empty and would be treated as "cancel", so default to proceed
  try {
    if ([Console]::IsInputRedirected) { Write-Host $msg -ForegroundColor DarkGray; return $true }
    return ((Read-Host $msg) -match '^[Yy]')
  } catch { return $true }
}

if (-not (Test-Path $Cli)) { Write-Host 'Incomplete package (missing bin\agarmor.mjs)' -ForegroundColor Red; Pause-IfInteractive; exit 1 }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host 'Node.js not detected' -ForegroundColor Red; Pause-IfInteractive; exit 1 }

if (-not (Confirm-OrProceed 'This will restore exe / asar / rules / hooks / settings and stop the proxy. Continue? [y/N]')) { Write-Host 'Cancelled'; exit 0 }

Write-Host ''
Write-Host '[*] Closing Antigravity (including child process tree, waiting for handles to release)' -ForegroundColor Cyan
$stopScript = Join-Path $Kit 'scripts\stop-host.ps1'
if (Test-Path $stopScript) { . $stopScript } else { function Stop-AntigravityAndWait { param($TimeoutSeconds) Start-Sleep -Seconds 6; return 1 } }
Stop-AntigravityAndWait -TimeoutSeconds 25 | Out-Null
$left = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue).Count
Write-Host ('[*] Remaining processes: ' + $left) -ForegroundColor DarkGray

Write-Host '[*] Rolling back layer by layer' -ForegroundColor Cyan
& node $Cli uninstall --apply
$code = $LASTEXITCODE

try {
  $removedAutoStart = $false
  $startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
  foreach ($name in @('agarmor-divert.lnk')) {
    $lnk = Join-Path $startup $name
    if (Test-Path $lnk) { Remove-Item $lnk -Force; $removedAutoStart = $true }
  }
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  if ((Test-Path $runKey) -and (Get-ItemProperty -Path $runKey -Name 'AgArmorDivert' -ErrorAction SilentlyContinue)) {
    Remove-ItemProperty -Path $runKey -Name 'AgArmorDivert' -ErrorAction SilentlyContinue
    $removedAutoStart = $true
  }
  if ($removedAutoStart) { Write-Host '[*] Removed startup auto-launch' -ForegroundColor Cyan }
} catch {}

Write-Host ''
Write-Host '[*] Restarting Antigravity' -ForegroundColor Cyan
& node $Cli app start | Out-Null

Write-Host ''
if ($code -eq 0) { Write-Host '[√] Uninstalled; host restored to unarmored state.' -ForegroundColor Green }
else { Write-Host '[!] Some layers failed to restore (see output above); you can re-run or verify manually.' -ForegroundColor Yellow }
Write-Host ''
Pause-IfInteractive
