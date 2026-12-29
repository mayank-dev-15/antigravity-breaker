# Close Antigravity and **wait until processes actually exit** (including child process tree)
#
# Incident background: previously only `Stop-Process -Force` + 3s sleep was used. Electron's child process tree
# (language_server.exe, etc.) often releases exe file handles several seconds after the main process,
# causing the subsequent binary layer write to hit "locked" and leave an "unarmored language_server.exe".
# Now: taskkill /F /T kills the entire child tree, then polls until gone from process table (up to 25s).

function Stop-AntigravityAndWait {
  param(
    [int]$TimeoutSeconds = 25,
    [string[]]$Names = @('Antigravity', 'language_server')
  )
  $killed = 0
  foreach ($n in $Names) {
    $procs = @(Get-Process -Name $n -ErrorAction SilentlyContinue)
    if ($procs.Count -eq 0) { continue }
    $killed += $procs.Count
    # taskkill prints ERROR to stderr when a process has already died with its parent tree, and caller
    # install.ps1's $ErrorActionPreference='Stop' treats that as a terminating error and exits.
    # Temporarily downgrade and swallow output; if it still won't die, let polling/caller fallback handle it.
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    foreach ($p in $procs) {
      if (-not (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) { continue }
      # /T = include child process tree; /F = force
      & taskkill.exe /F /T /PID $p.Id 2>&1 | Out-Null
    }
    $ErrorActionPreference = $prevEap
  }
  if ($killed -eq 0) { return 0 }

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $left = 0
    foreach ($n in $Names) {
      $left += @(Get-Process -Name $n -ErrorAction SilentlyContinue).Count
    }
    if ($left -eq 0) { return $killed }
    Start-Sleep -Milliseconds 400
  }
  # Return even on timeout, letting caller decide (binary layer also has its own locked fallback)
  return $killed
}
