// doctor: environment gate. Must pass before writing exe/asar.
import { existsSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { EXIT } from '../util/args.mjs'
import { processRunning, listening } from '../probe/alive.mjs'
import { hookTargets, readHooks } from '../layers/hooks.mjs'

/** Extract the script path after `node / node.exe` from a hook command (supports Windows backslashes and absolute paths) */
export function extractHookScript(command) {
  const m = String(command || '').trim().match(/^(?:"[^"]*[\\/]node(?:\.exe)?"|(?:[^\s"]*[\\/])?node(?:\.exe)?)\s+(.+)$/i)
  if (!m) return null
  return m[1].trim().replace(/^"|"$/g, '')
}

/** Scan all global hooks.json files and find `node <path>` entries pointing to non-existent files */
function danglingHooks(cfg) {
  const bad = []
  for (const dir of hookTargets(cfg, [])) {
    const p = join(dir, 'hooks.json')
    if (!existsSync(p)) continue
    const r = readHooks(p)
    if (!r.ok) { bad.push(p + ' parse failed'); continue }
    for (const evs of Object.values(r.data || {})) {
      for (const arr of Object.values(evs || {})) {
        for (const item of [].concat(arr)) {
          for (const h of [].concat(item.hooks || item)) {
            if (!h || !h.command) continue
            const fp = extractHookScript(h.command)
            if (!fp) continue
            if (!existsSync(fp)) bad.push(fp)
          }
        }
      }
    }
  }
  return bad
}

export async function run(cfg, { flags }) {
  const items = []
  const push = (name, ok, detail = '') => items.push({ name, ok, detail })

  push('node>=20', Number(process.versions.node.split('.')[0]) >= 20, process.versions.node)
  push('host dir', Boolean(cfg.hostRoot), cfg.hostRoot || 'not found')
  push(basename(cfg.binaryPath || '') || 'language_server', existsSync(cfg.binaryPath || ''), cfg.binaryPath || '')
  push('app.asar', existsSync(cfg.asarPath || ''), cfg.asarPath || '')

  // Writability: try writing a temp file in the same directory as asar (more reliable than checking process names alone)
  let writable = false
  try {
    const probe = join(cfg.asarPath ? dirname(cfg.asarPath) : join(cfg.hostRoot || '', 'resources'), '.agarmor-write-test')
    writeFileSync(probe, 'x')
    rmSync(probe, { force: true })
    writable = true
  } catch { writable = false }
  push('resources writable', writable, writable ? '' : 'in use or insufficient permissions')

  // App running / port occupied are normal after installation; report as info items rather than environment failures
  const app = processRunning('Antigravity.exe').running ? { running: true } : processRunning('Antigravity.exe')
  push('Antigravity status', true, app.running ? 'running -> writing exe/asar will be deferred; restart with agarmor app restart' : 'not running -> can write exe/asar directly')
  for (const port of [cfg.divert?.port ?? 50100, cfg.hud?.port ?? 50101]) {
    let busy = listening(port).listening
    if (!busy) { await new Promise((r) => setTimeout(r, 200)); busy = listening(port).listening }
    push(`port ${port}`, true, busy ? 'in use' : 'free')
  }

  // Dangling hooks: `node <path>` in hooks.json pointing to a missing file -> every tool call will hang
  try {
    const dangling = danglingHooks(cfg)
    push('hook commands resolvable', dangling.length === 0, dangling.length ? dangling.slice(0, 3).join(' ; ') : '')
  } catch { push('hook commands resolvable', true, 'check failed') }

  const ok = items.every((i) => i.ok)
  if (flags.json) { console.log(JSON.stringify({ ok, items }, null, 2)); return ok ? EXIT.OK : EXIT.ACTION }
  for (const i of items) console.log(`${i.ok ? 'OK  ' : 'WARN'} ${i.name}${i.detail ? '  ' + i.detail : ''}`)
  return ok ? EXIT.OK : EXIT.ACTION
}
