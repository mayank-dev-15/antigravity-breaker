// app: restart host. Must go through WMI — GUI child processes launched by Start-Process in a short-lived console get killed with it
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { isRunning, killApp, launchApp } from '../util/launch.mjs'
import { join, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { status as ideStatus, rollback as ideRollback } from '../layers/ide.mjs'
import { listening } from '../probe/alive.mjs'
import { IS_MAC, IS_LINUX, appBundleOf } from '../util/platform.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const BIN = join(HERE, '..', '..', 'bin', 'agarmor.mjs')

/** Diversion consistency gate: when asar points to localhost, the proxy must be alive.
 *  This gate prevents the "asar points to 127.0.0.1, proxy not started -> account init 502 -> logged out" issue.
 *  Returns { ok, note } */
async function ensureDivertAlive(cfg) {
  const st = ideStatus(cfg)
  if (!st.local) return { ok: true, note: 'asar not diverted, proxy not needed' }
  const port = cfg.divert?.port ?? 50100
  const alive = () => Boolean(listening(port).listening)
  if (alive()) return { ok: true, note: 'proxy running' }

  log.warn(`asar points to 127.0.0.1:${port}, but proxy is not running — launching the app now would lose login; starting proxy first`)
  try {
    const child = spawn(process.execPath, [BIN, 'divert', 'start'], {
      cwd: join(HERE, '..', '..'), detached: true, stdio: 'ignore', windowsHide: true,
    })
    child.unref()
  } catch (e) {
    log.error('Failed to start proxy: ' + e.message)
  }
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (alive()) return { ok: true, note: 'proxy auto-started' }
  }
  return { ok: false, note: 'failed to start proxy' }
}

export async function run(cfg, { flags, opts, rest }) {
  const sub = rest[0] || 'status'
  // macOS passes .app bundle (for open -a), Linux prefers antigravity/Antigravity, Windows passes exe
  const exe = IS_MAC
    ? appBundleOf(cfg.hostRoot || '')
    : IS_LINUX
      ? (existsSync(join(cfg.hostRoot || '', 'antigravity'))
          ? join(cfg.hostRoot || '', 'antigravity')
          : join(cfg.hostRoot || '', 'Antigravity'))
      : join(cfg.hostRoot || '', 'Antigravity.exe')

  if (sub === 'status') {
    log.raw('app ' + (isRunning() ? 'running' : 'not running'))
    return EXIT.OK
  }
  if (sub === 'stop') {
    killApp()
    log.ok('stopped')
    return EXIT.OK
  }
  if (sub === 'start' || sub === 'restart') {
    // CDP requested while app is already running: under single-instance mode, start only activates the existing window without opening the port,
    // so we must kill and relaunch first (otherwise badge check / e2e cannot get CDP).
    const wantsCdp = Boolean(opts.cdp)
    const cdpAlive = wantsCdp && Boolean(listening(Number(opts.cdp)).listening)
    if (isRunning() && (sub === 'restart' || (wantsCdp && !cdpAlive))) {
      killApp()
      await new Promise((r) => setTimeout(r, 2500))
    }

    // Pass consistency gate at startup: better to fall back to unarmored than launch the app in a state where it cannot reach the account service
    const g = await ensureDivertAlive(cfg)
    if (!g.ok) {
      log.warn('Proxy could not be recovered -> restoring asar to official original first (loses armor, preserves login)')
      try {
        const r = ideRollback(cfg)
        log.warn('asar restored: ' + (r.restored ? 'ok' : (r.reason || 'failed')))
      } catch (e) { log.error('Failed to restore asar: ' + e.message) }
    } else {
      log.info(g.note)
    }

    const args = opts.cdp ? ['--remote-debugging-port=' + opts.cdp] : []
    const r = launchApp(exe, args)
    log.ok('Started pid=' + r.pid + (opts.cdp ? ' (CDP ' + opts.cdp + ')' : ''))
    return EXIT.OK
  }
  log.error('app <status|start|stop|restart>')
  return EXIT.FATAL
}
