// Launch host: must go through WMI Create on Windows.
// Pitfall: GUI child processes launched with Start-Process from a short-lived pwsh session
// get killed when the console job ends, appearing as "app exits silently, main.log not written".
// macOS does not have this pitfall: `open -a <bundle> --args ...` launches via launchd, detached from the terminal.
import { execFileSync, spawn } from 'node:child_process'
import { IS_MAC, IS_LINUX, shortName } from './platform.mjs'
import { parseTasklistCsv } from '../probe/alive.mjs'

/** Build PowerShell single-quoted literal for Win32_Process Create, preventing syntax errors if path contains single quotes */
export function buildPsLaunchCommand(exePath, extraArgs = []) {
  const line = ['"' + exePath + '"', ...extraArgs].join(' ')
  const escaped = line.replace(/'/g, "''")
  return `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${escaped}' }; if ($r.ReturnValue -eq 0) { $r.ProcessId }`
}

export function launchApp(exePath, extraArgs = []) {
  if (IS_MAC) {
    // exePath may be a .app bundle or Contents/MacOS/Antigravity; normalize to the bundle
    const i = exePath.indexOf('.app/')
    const bundle = i >= 0 ? exePath.slice(0, i + 4) : exePath
    execFileSync('open', ['-a', bundle, '--args', ...extraArgs], { encoding: 'utf8', timeout: 30000 })
    let pid = null
    try { pid = Number(execFileSync('pgrep', ['-x', 'Antigravity'], { encoding: 'utf8', timeout: 10000 }).trim().split(/\s+/)[0]) || null } catch {}
    return { pid }
  }
  if (IS_LINUX) {
    const child = spawn(exePath, extraArgs, { detached: true, stdio: 'ignore' })
    child.unref()
    return { pid: child.pid || null }
  }
  const args = ['-NoProfile', '-NonInteractive', '-Command', buildPsLaunchCommand(exePath, extraArgs)]
  const out = execFileSync('powershell.exe', args, { encoding: 'utf8', timeout: 30000, windowsHide: true }).trim()
  return { pid: Number(out) || null }
}

export function isRunning(name = 'Antigravity.exe') {
  if (IS_MAC || IS_LINUX) {
    try {
      const out = execFileSync('pgrep', [IS_LINUX ? '-fi' : '-x', shortName(name)], { encoding: 'utf8', timeout: 10000 }).trim()
      return Boolean(out)
    } catch { return false }
  }
  try {
    const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true })
    return parseTasklistCsv(out, name)
  } catch { return false }
}

export function killApp(names = ['Antigravity.exe', 'language_server.exe']) {
  for (const n of names) {
    if (IS_MAC || IS_LINUX) {
      try { execFileSync('pkill', [IS_LINUX ? '-fi' : '-x', shortName(n)], { stdio: 'ignore' }) } catch {}
    } else {
      try { execFileSync('taskkill', ['/IM', n, '/F'], { stdio: 'ignore', windowsHide: true }) } catch {}
    }
  }
}
