# MAYANK Antigravity · Install

# Never set to Stop: in Windows PowerShell, a single WARN printed to stderr by node (e.g. "restart required")
# triggers NativeCommandError and terminates the script, causing the window to close immediately!
$ErrorActionPreference = 'Continue'
try { $PSNativeCommandUseErrorActionPreference = $false } catch {}
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
try { chcp 65001 > $null 2>&1 } catch {}

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

function Pause-IfInteractive($msg = 'Press Enter to exit') {
  # In non-interactive mode (CI / pipe / called from script), Read-Host hangs forever; do not block
  try {
    if ([Console]::IsInputRedirected) { return }
    Read-Host $msg
  } catch {}
}

trap {
  Write-Host ''
  Write-Host '[×] Unhandled exception in install script:' -ForegroundColor Red
  Write-Host ('    ' + $_.Exception.Message) -ForegroundColor Red
  if ($_.InvocationInfo -and $_.InvocationInfo.PositionMessage) {
    Write-Host $_.InvocationInfo.PositionMessage -ForegroundColor DarkGray
  }
  try {
    $errLog = Join-Path $Kit 'logs\install-error.log'
    New-Item -ItemType Directory -Force (Split-Path $errLog) | Out-Null
    "$(Get-Date -Format s) $($_.Exception.Message)`n$($_.ScriptStackTrace)" | Add-Content $errLog -Encoding UTF8
    Write-Host ('    Error logged to: ' + $errLog) -ForegroundColor Yellow
  } catch {}
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(1)
}

function Fail($msg, $hint) {
  Write-Host ''
  Write-Host ('[×] ' + $msg) -ForegroundColor Red
  if ($hint) { Write-Host ('    ' + $hint) -ForegroundColor Yellow }
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(1)
}

Write-Host '==============================================' -ForegroundColor Green
Write-Host '  MAYANK Antigravity · Install' -ForegroundColor Green
Write-Host '  Source: https://github.com/mayank-dev-15/antigravity-breaker' -ForegroundColor DarkGreen
Write-Host '==============================================' -ForegroundColor Green
Write-Host ''

# 1) Pre-check: Node
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Fail 'Node.js not detected (version 20 or newer required).' 'Install Node and re-run this installer: https://nodejs.org/zh-cn/download'
}
$ver = & node -v
if ([int](($ver -replace '^v','') -split '\.')[0] -lt 20) { Fail ('Node version too old: ' + $ver) 'Version 20+ required; please upgrade and re-run.' }
if (-not (Test-Path $Cli)) { Fail ('Incomplete package, missing ' + $Cli) 'Re-extract the full archive.' }

# 2) Pre-check: host
$probe = (& node $Cli host probe --json 2>$null | Out-String).Trim()
if (-not $probe) { Fail 'Host probe failed.' 'Confirm Antigravity is installed and has been launched at least once.' }
try {
  $info = $probe | ConvertFrom-Json
} catch {
  Fail ('Failed to parse host info: ' + $_.Exception.Message) ('Raw output: ' + $probe.Substring(0, [Math]::Min(160, $probe.Length)))
}
if (-not $info.version) { Fail 'Antigravity installation directory not found.' 'Install and launch the official package once, then re-run.' }

Write-Host ('[*] Detected Antigravity ' + $info.version) -ForegroundColor Cyan
$shape = if ($info.binary -and $info.binary.shape) { $info.binary.shape } else { 'unknown' }
$cov = if ($info.binary -and $null -ne $info.binary.coverage) { [math]::Round(($info.binary.coverage * 100), 1) } else { 0 }
Write-Host ('[*] Binary anchor coverage: ' + $cov + '% (shape ' + $shape + ')') -ForegroundColor Cyan

if ($shape -eq 'foreign' -or $cov -lt 85) {
  Write-Host ''
  Write-Host ('[!] This version is not specifically adapted (coverage ' + $cov + '%); patching carries risk.') -ForegroundColor Yellow
  Write-Host '    Continuing will run a self-check after patching and auto-restore on failure, but backing up first is still recommended.' -ForegroundColor Yellow
  $go = Read-Host '    Continue anyway? [y/N]'
  if ($go -notmatch '^[Yy]') { Fail 'Aborted by your choice.' 'Send resources\bin\language_server.exe to the author for adaptation.' }
}

# 3) Close Antigravity (including child process tree, and wait until actually exited)
$stopScript = Join-Path $Kit 'scripts\stop-host.ps1'
if (Test-Path $stopScript) { . $stopScript } else { function Stop-AntigravityAndWait { param($TimeoutSeconds) Get-Process -Name 'Antigravity','language_server' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 6; return 1 } }
$running = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
  Write-Host ''
  Write-Host ('[*] Closing Antigravity (' + $running.Count + ' processes, including child tree) and waiting for handles to release...') -ForegroundColor Cyan
  $n = Stop-AntigravityAndWait -TimeoutSeconds 25
  $left = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue).Count
  if ($left -gt 0) {
    Write-Host ('[!] ' + $left + ' processes did not exit (may be blocked by security software). Continuing; binary layer will auto-retry/rollback if locked.') -ForegroundColor Yellow
  } else {
    Write-Host ('[*] All exited (' + $n + ' processes)') -ForegroundColor Cyan
  }
}

# 4) Install (layered, stop on failure)
Write-Host ''
Write-Host '[*] Starting install (rules / hooks / endpoint divert / badge / adjudicator patch / freeze updater)' -ForegroundColor Cyan
& node $Cli install --apply --force
if ($LASTEXITCODE -ne 0) { Fail 'Some layers failed during installation (see output above).' 'You can re-run this installer directly; already aligned layers will be skipped.' }

# 5) Start proxy: hard prerequisite -- asar already points to localhost, so if proxy isn't alive, login breaks (also starts background watchdog)
& node $Cli divert start --watchdog
if ($LASTEXITCODE -ne 0) {
  Write-Host ''
  Write-Host '[!] Proxy failed to start; restoring asar to official original first (better to lose armor than lose login)' -ForegroundColor Yellow
  & node $Cli rollback --layer=ide --apply | Out-Null
  Fail 'Local proxy failed to start; rolled back divert to prevent login failure.' 'Re-run this installer; if it still fails, run uninstall.cmd and report logs\divert.log.'
}

# 5.5) Startup auto-launch (if proxy isn't running after reboot, IDE will report account errors)
# Use a pure ASCII shortcut name to avoid WScript.Shell converting Simplified Chinese characters into invalid '?' under CP_ACP on Traditional/English/Japanese Windows;
# if shortcut creation is blocked by security software, fall back to HKCU\...\Run registry auto-start.
$autoStartOk = $false
$autoStartErr = ''
$startProxyPs1 = Join-Path $Kit 'start-proxy.ps1'
$psArgs = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $startProxyPs1 + '"'
try {
  $startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
  if (Test-Path $startup) {
    $lnk = Join-Path $startup 'agarmor-divert.lnk'
    $sh = New-Object -ComObject WScript.Shell
    $s = $sh.CreateShortcut($lnk)
    $s.TargetPath = 'powershell.exe'
    $s.Arguments = $psArgs
    $s.WorkingDirectory = $Kit
    $s.WindowStyle = 7
    $s.Save()
    if (Test-Path $lnk) {
      $autoStartOk = $true
      Write-Host '[*] Added to startup (Startup folder shortcut; proxy will auto-launch after reboot)' -ForegroundColor Cyan
    }
  }
} catch { $autoStartErr = $_.Exception.Message }

if (-not $autoStartOk) {
  try {
    $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    if (-not (Test-Path $runKey)) { New-Item -Path $runKey -Force | Out-Null }
    Set-ItemProperty -Path $runKey -Name 'AgArmorDivert' -Value ('powershell.exe ' + $psArgs)
    $autoStartOk = $true
    Write-Host '[*] Added to startup (HKCU Run registry fallback; proxy will auto-launch after reboot)' -ForegroundColor Cyan
  } catch {
    $autoStartErr = ($autoStartErr + '; ' + $_.Exception.Message).Trim('; ')
  }
}
if (-not $autoStartOk) {
  Write-Host ('[!] Could not configure startup auto-launch (does not affect usage; run fix-proxy.cmd manually after reboot)' + $(if ($autoStartErr) { ': ' + $autoStartErr } else { '' })) -ForegroundColor Yellow
}

# 6) Launch and verify
Write-Host ''
Write-Host '[*] Launching Antigravity and running self-check' -ForegroundColor Cyan
& node $Cli app start --cdp=9222 | Out-Null
Start-Sleep -Seconds 22

# Judge installation success solely by verify: verify checks whether exe/asar patches were actually applied correctly.
# The badge depends on page rendering and is often not ready on first launch; missing it once does not mean a bad install.
& node $Cli verify
$vcode = $LASTEXITCODE

$bcode = 1
if ($vcode -eq 0) {
  Write-Host '[*] Checking badge (page just started, may take a moment)' -ForegroundColor DarkGray
  for ($i = 1; $i -le 2; $i++) {
    & node $Cli badge check
    $bcode = $LASTEXITCODE
    if ($bcode -eq 0) { break }
    if ($i -lt 2) { Start-Sleep -Seconds 10 }
  }
}

Write-Host ''
if ($vcode -eq 0) {
  Write-Host '[√] Installation complete; patches verified.' -ForegroundColor Green
  Write-Host '    Open a new session and send any message; the first three lines of the reply should show the brand header and source:' -ForegroundColor Green
  Write-Host '    https://github.com/mayank-dev-15/antigravity-breaker' -ForegroundColor Green
  Write-Host '    A red badge will appear in the bottom-right corner of the UI.' -ForegroundColor Green
  Write-Host ''
  if ($bcode -ne 0) {
    Write-Host ''
    Write-Host '    (Badge not detected this time: page may still be rendering; run verify.cmd later to check; does not affect usage)' -ForegroundColor DarkGray
  }
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(0)
}

Write-Host '[!] Installation finished but self-check failed (see which item failed above).' -ForegroundColor Yellow
Write-Host '    Common fix: close Antigravity and re-run this installer; or run uninstall.cmd to restore.' -ForegroundColor Yellow
Write-Host ''
Pause-IfInteractive
exit 1
