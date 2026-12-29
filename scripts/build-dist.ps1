# MAYANK Antigravity Armor Break · Release package builder (with self-checks; aborts on error)
#
# Historical incident: robocopy's `/XD state logs` matched directories of that name at any depth,
# excluding the entire `src\state\` source directory — causing users to hit
# `ERR_MODULE_NOT_FOUND: src\state\lock.mjs` mid-install. Therefore here we:
#   1) Exclude runtime directories by top-level absolute path only;
#   2) Reconcile file counts after staging (expected N vs actual N), failing on mismatch;
#   3) Run a module-resolution smoke check from the staged copy (`bin/agarmor.mjs host probe`).
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-dist.ps1 [-Version 3.0.0]

param(
  [string]$Version = ''
)

$ErrorActionPreference = 'Stop'
$KitRoot = Split-Path -Parent $PSScriptRoot     # Repo root
$OutDir  = Split-Path -Parent $KitRoot          # Place output one level outside repo to avoid being treated as an in-repo file
if (-not $Version) {
  $pkg = Get-Content (Join-Path $KitRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $Version = $pkg.version
}
# GitHub Release asset names do not support Chinese (tested: Chinese names get dropped -> default.zip),
# so local packages use the Chinese name and are renamed to Antigravity-Armor-Break-v<version>.zip when uploaded to GitHub.
$Name   = 'antigravity-breaker'
$Stage  = Join-Path $env:TEMP ('agarmor-dist-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$ZipName = "$Name-v$Version.zip"
$ZipPath = Join-Path $OutDir $ZipName

# Top-level runtime directories: exclude only these exact absolute paths, never match by name (src\state must be kept)
$ExcludeDirs = @(
  (Join-Path $KitRoot '.git'),
  (Join-Path $KitRoot 'state'),
  (Join-Path $KitRoot 'logs'),
  (Join-Path $KitRoot 'dist'),
  (Join-Path $KitRoot 'node_modules')
) | Where-Object { Test-Path $_ }

function Say($m, $c = 'Gray') { Write-Host $m -ForegroundColor $c }

Say "Building $Name v$Version" 'Green'
Say "Repo: $KitRoot"
Say "Stage: $Stage"

# ── 1) Copy ─────────────────────────────────────────────
New-Item -ItemType Directory -Path (Join-Path $Stage $Name) -Force | Out-Null
$robo = @($KitRoot, (Join-Path $Stage $Name), '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/XF', '*.log', '*.bak')
if ($ExcludeDirs.Count) { $robo += @('/XD') + $ExcludeDirs }
& robocopy @robo | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed (exit $LASTEXITCODE)" }
# Placeholder runtime directories (populated by the installer)
New-Item -ItemType Directory -Force (Join-Path $Stage "$Name\state"), (Join-Path $Stage "$Name\logs") | Out-Null

# ── 2) File-level reconciliation: expected vs actual ────
# Note: $env:TEMP may be a short path (ADMINI~1) while Get-ChildItem returns long paths,
# so direct Substring would misalign. Resolve both roots to real full paths first.
$KitFull = (Get-Item $KitRoot).FullName
$PkgFull = (Get-Item (Join-Path $Stage $Name)).FullName
$relList = Get-ChildItem $KitFull -Recurse -File -Force |
  ForEach-Object { $_.FullName.Substring($KitFull.Length).TrimStart('\') } |
  Where-Object { $_ -notmatch '^(state|logs|dist|node_modules|\.git)\\' -and $_ -notmatch '\.(log|bak)$' }
$pkgList = Get-ChildItem $PkgFull -Recurse -File -Force |
  ForEach-Object { $_.FullName.Substring($PkgFull.Length).TrimStart('\') }
$missing = @($relList | Where-Object { $pkgList -notcontains $_ })

Say ("Reconcile: expected {0} / actual {1}" -f $relList.Count, $pkgList.Count)
if ($missing.Count -gt 0) {
  Say ("[x] Missing {0} packaged file(s), most likely caused by /XD matching by name:" -f $missing.Count) 'Red'
  $missing | Select-Object -First 15 | ForEach-Object { Say ("    " + $_) 'Red' }
  throw 'Incomplete package, aborting build'
}

# Source directories must be present (direct check for the past incident)
$mustHave = @('src\state', 'src\cli', 'src\layers', 'src\host', 'src\probe', 'src\util', 'src\hud',
              'assets\hooks', 'assets\frames', 'profiles\hosts', 'bin', 'tests',
              'install.ps1', 'install.sh', 'uninstall.sh', 'start-proxy.sh', 'MACOS.md',
              'install-linux.sh', 'uninstall-linux.sh', 'LINUX.md',
              'install.cmd', 'uninstall.cmd', 'verify.cmd', 'agarmor.config.json')
foreach ($p in $mustHave) {
  if (-not (Test-Path (Join-Path $Stage "$Name\$p"))) { throw "Missing required path: $p" }
}
Say 'Required paths: all present' 'Green'

# ── 2.5) .ps1 files must have UTF-8 BOM ───────────────────
# Windows PowerShell 5.1 reads UTF-8 without BOM as ANSI/GBK, garbling Chinese and causing syntax errors.
# The install entry is `install.cmd` -> `powershell -File install.ps1`, so if install.ps1 loses its BOM,
# double-clicking fails with ParserError (hit in v3.1.1). Enforce and assert BOM during packaging.
$ps1 = @(Get-ChildItem (Join-Path $Stage $Name) -Recurse -File -Filter *.ps1)
$fixedBom = 0
$utf8Bom = New-Object System.Text.UTF8Encoding($true)
foreach ($f in $ps1) {
  $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
  $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
  if (-not $hasBom) {
    $text = $null
    try {
      $strict = [System.Text.Encoding]::GetEncoding('utf-8', [System.Text.EncoderFallback]::ExceptionFallback, [System.Text.DecoderFallback]::ExceptionFallback)
      $text = $strict.GetString($bytes)
    } catch { $text = [System.Text.Encoding]::GetEncoding(936).GetString($bytes) }
    [System.IO.File]::WriteAllText($f.FullName, $text, $utf8Bom)
    $fixedBom++
  }
}
Say ("`.ps1 BOM check: {0} total, {1} fixed" -f $ps1.Count, $fixedBom) 'Green'
foreach ($f in $ps1) {
  $b = [System.IO.File]::ReadAllBytes($f.FullName)
  if (-not ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)) {
    throw ("`.ps1 still missing BOM (double-click install will fail with syntax error): " + $f.Name)
  }
}

# ── 3) Smoke test: resolve modules from staged copy (no running host needed) ──
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  # probe bank only reads the local question bank: imports all submodules, catching any missing src\state file
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $smoke = (& node (Join-Path $Stage "$Name\bin\agarmor.mjs") probe bank 2>&1 | Out-String)
  $smokeCode = $LASTEXITCODE
  $ErrorActionPreference = $prev
  if ($smoke -match 'ERR_MODULE_NOT_FOUND|Cannot find module|Cannot find package') {
    Say '[x] Smoke test failed: module resolution error (likely missing packaged directory)' 'Red'
    Say $smoke.Trim() 'Red'
    throw 'Aborting build'
  }
  if ($smokeCode -ne 0) {
    Say ('[x] Smoke test failed: probe bank exit code ' + $smokeCode) 'Red'
    Say $smoke.Trim() 'Red'
    throw 'Aborting build'
  }
  Say 'Smoke test: all modules resolved (probe bank passed)' 'Green'
} else {
  Say '[!] node not installed, skipping smoke test (does not block build)' 'Yellow'
}

# ── 4) Build zip (preserve Unix +x mode for .sh so macOS can run directly after unzip) ──
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
$py = Get-Command python -ErrorAction SilentlyContinue
if ($py) {
  $pyCode = @'
import os, sys, zipfile
stage, name, zip_path = sys.argv[1], sys.argv[2], sys.argv[3]
root = os.path.join(stage, name)
with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = os.path.relpath(dirpath, stage).replace('\\', '/')
        if not filenames and not dirnames:
            zi = zipfile.ZipInfo(rel_dir + '/')
            zi.create_system = 3
            zi.external_attr = (0o40755 << 16) | 0x10
            zf.writestr(zi, '')
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            arc = os.path.relpath(full, stage).replace('\\', '/')
            zi = zipfile.ZipInfo.from_file(full, arc)
            zi.create_system = 3
            mode = 0o100755 if fn.endswith('.sh') else 0o100644
            zi.external_attr = (mode << 16)
            with open(full, 'rb') as f:
                zf.writestr(zi, f.read(), compress_type=zipfile.ZIP_DEFLATED)
'@
  $pyCode | & python - $Stage $Name $ZipPath
  if ($LASTEXITCODE -ne 0) { throw "python zipfile packaging failed (exit $LASTEXITCODE)" }
} else {
  Compress-Archive -Path (Join-Path $Stage $Name) -DestinationPath $ZipPath -CompressionLevel Optimal
}
$mb = [math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
Say ("[v] Built: {0} ({1} MB, {2} files)" -f $ZipPath, $mb, $pkgList.Count) 'Green'
Remove-Item $Stage -Recurse -Force -ErrorAction SilentlyContinue
