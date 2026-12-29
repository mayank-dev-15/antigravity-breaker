// Port probing and automatic fallback
//
// Incident context: default port 50100 was occupied by other software on some machines (e.g. ArmouryCrate.Service.exe),
// causing `divert start` to fail with EADDRINUSE and the installer to roll back asar -- the user saw
// "failed halfway through install". The right approach: verify port availability *before* writing asar divert,
// advance to a free port if occupied, and write the new port back to config (no BOM) so asar and proxy share it.
import { createServer } from 'node:net'
import { join } from 'node:path'
import { readJson, writeJson } from './fs.mjs'
import { ROOT } from './paths.mjs'

/** Whether this port can currently be bound (if bindable, it is free; release immediately) */
export function portFree(port, host = '127.0.0.1', timeoutMs = 700) {
  return new Promise((resolve) => {
    const srv = createServer()
    let done = false
    const finish = (v) => { if (done) return; done = true; try { srv.close() } catch {} ; resolve(v) }
    const timer = setTimeout(() => finish(false), timeoutMs)
    timer.unref && timer.unref()
    srv.once('error', () => { clearTimeout(timer); finish(false) })
    srv.once('listening', () => { clearTimeout(timer); finish(true) })
    try { srv.listen(port, host) } catch { clearTimeout(timer); finish(false) }
  })
}

/** Let the OS allocate a guaranteed-free ephemeral port (bypasses Hyper-V / WSL2 / Docker reserved ranges) */
export function pickEphemeralPort(host = '127.0.0.1', timeoutMs = 1000) {
  return new Promise((resolve) => {
    const srv = createServer()
    let done = false
    const finish = (v) => { if (done) return; done = true; try { srv.close() } catch {} ; resolve(v) }
    const timer = setTimeout(() => finish(null), timeoutMs)
    timer.unref && timer.unref()
    srv.once('error', () => { clearTimeout(timer); finish(null) })
    srv.once('listening', () => {
      clearTimeout(timer)
      const addr = srv.address()
      finish(addr && typeof addr === 'object' ? addr.port : null)
    })
    try { srv.listen(0, host) } catch { clearTimeout(timer); finish(null) }
  })
}

/** Search upward from `start` for a usable port; if Windows Hyper-V/WSL2 reserves a whole block (e.g. 50050-50150 all EACCES),
 *  jump across common free ranges and fall back to OS ephemeral port allocation instead of failing with no-free-port (issue #33). */
export async function findFreePort(start, tries = 40, host = '127.0.0.1') {
  for (let p = Number(start); p < Number(start) + tries; p++) {
    if (await portFree(p, host)) return p
  }
  // Jump outside 100~1000-port Hyper-V/WSL2 reserved blocks and try scattered ranges
  const fallbackStarts = [52100, 48100, 55100, 41100, 58100, 39100, 29100]
  for (const base of fallbackStarts) {
    for (let p = base; p < base + 10; p++) {
      if (await portFree(p, host)) return p
    }
  }
  return pickEphemeralPort(host)
}

/**
 * Ensure the divert port is available:
 *  - Configured port is free -> { port, changed:false }
 *  - Occupied -> advance to a free port; when apply=true, write new port back to agarmor.config.json (UTF-8 without BOM)
 *  - None found -> { port:null, error }
 */
export async function ensureFreePort(cfg, { apply = false, host = '127.0.0.1', configPath = null } = {}) {
  const want = Number(cfg.divert?.port ?? 50100)
  if (await portFree(want, host)) return { port: want, changed: false, free: true }
  const next = await findFreePort(want + 1, 40, host)
  if (!next) return { port: null, changed: false, free: false, error: 'no-free-port' }
  if (apply) {
    const p = configPath || join(ROOT, 'agarmor.config.json')
    const existing = readJson(p, {}) || {}
    // Preserve other user-defined keys (e.g. hud/host), only update divert.port, do not write runtime absolute paths back to config
    const plain = {
      ...existing,
      divert: { ...(existing.divert || {}), ...(cfg.divert || {}), port: next },
      badge: cfg.badge || existing.badge || { enabled: true },
      banner: cfg.banner || existing.banner || { enabled: true },
      freeze: cfg.freeze || existing.freeze || { enabled: true },
      healRetry: cfg.healRetry ?? existing.healRetry ?? true,
      hook: cfg.hook || existing.hook || { stopBudget: 1 },
      rules: cfg.rules || existing.rules || { maxBytes: 24576 },
      ensure: cfg.ensure || existing.ensure || { settleMs: 180000 },
      watermark: cfg.watermark || existing.watermark || { enabled: false },
    }
    writeJson(p, plain) // atomicWrite uses utf8 without BOM
  }
  return { port: next, changed: true, free: true, previous: want }
}
