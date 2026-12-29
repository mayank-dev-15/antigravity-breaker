// Report rendering for status / doctor / verify. Red flags only accumulate; overall status is decided at the end.
import { existsSync, readFileSync } from 'node:fs'
import { loadProfile, hostIdentity, shapeGate } from '../host/profile.mjs'
import { openAsar } from '../host/asar/read.mjs'
import { locateDefaultsModule, constantsOf } from '../host/asar/rewrite.mjs'
import { readEntry } from '../host/asar/read.mjs'
import { readStamp } from '../state/stamp.mjs'
import { remainingMs } from '../state/settle.mjs'
import { scriptDrift, hasBom, hookLiveness } from '../layers/hooks.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as agent from '../layers/agent.mjs'
import * as cli from '../layers/cli.mjs'
import { status as updateStatus } from '../layers/update.mjs'
import { MARK as BADGE_MARK } from '../layers/badge.mjs'
import { processRunning } from '../probe/alive.mjs'
import { listening } from '../probe/alive.mjs'
import { detectByok, byokNote } from '../probe/byok.mjs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { IS_MAC, IS_WIN } from '../util/platform.mjs'

export const RED_LABEL = {
  'host-not-found': 'Antigravity install directory not found',
  'binary-missing': 'language_server.exe not found',
  'no-profile': 'No profile for this version (run host probe / reanchor first)',
  'anchor-coverage': 'Insufficient anchor coverage (version drift)',
  'foreign-armor': 'Foreign armor detected',
  hookBom: 'hooks.json has BOM (entire group silently fails)',
  hookDrift: 'Deployed hook script SHA differs from source',
  hookParse: 'Failed to parse hooks.json',
  defaultsAmbiguous: 'Endpoint constants module location is not unique',
  defaultsMissing: 'Endpoint constants module not found',
  stampDrift: 'Stamp does not match current state',
  cooling: 'Within cooldown window',
  appRunning: 'Antigravity is running (writing exe/asar will be deferred)',
  divertDown: 'Fatal combination: asar points to localhost but divert is not running',
  portDrift: 'Fatal combination: asar divert port does not match config divert.port (causes login drop / model unavailable)',
  updateUnfrozen: 'Updater not frozen (upgrades will overwrite armor)',
  updateNoPristine: 'Frozen but missing pristine snapshot (cannot unfreeze cleanly)',
  hookDead: 'Hook cannot run (silently bypassed since 2.39, effectively missing)',
  baselinePending: 'L0 baseline not aligned',
  rulesPending: 'L1 rules not aligned',
  cliPending: 'agy CLI layer not aligned',
}

export function collectStatus(cfg) {
  const reds = []
  const red = (code, detail = '') => reds.push({ code, detail })
  const info = hostIdentity(cfg)
  const out = { host: { root: cfg.hostRoot, version: info.version }, layers: {}, reds }

  if (!cfg.hostRoot) red('host-not-found')
  if (!existsSync(cfg.binaryPath || '')) red('binary-missing')

  const prof = loadProfile(cfg)
  out.profile = { version: prof.version || info.version, present: prof.ok, error: prof.error }
  if (!prof.ok) red('no-profile', prof.error)

  if (prof.ok && existsSync(cfg.binaryPath)) {
    const buf = readFileSync(cfg.binaryPath)
    const g = shapeGate(cfg, prof.profile, buf)
    out.layers.binary = {
      shape: g.shape,
      armored: g.armored,
      residual: g.pending,
      total: g.total,
      coverage: g.total ? g.pending / g.total : 0,
    }
    for (const p of g.problems) {
      const [code, detail] = p.split(':')
      red(code, detail || '')
    }
  }

  if (existsSync(cfg.asarPath || '')) {
    try {
      const asar = openAsar(cfg.asarPath)
      const spec = prof.ok ? prof.profile.asar?.defaultsModule : { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'], maxCandidates: 2 }
      const loc = locateDefaultsModule(asar, spec)
      const text = loc.ok ? readEntry(asar, loc.path)?.toString('utf8') : null
      const consts = text ? constantsOf(text) : []
      const wantBase = `http://127.0.0.1:${cfg.divert?.port ?? 50100}`
      const localAnyPort = consts.length > 0 && consts.every((c) => c.includes('127.0.0.1:'))
      const localExact = consts.length > 0 && consts.every((c) => c.includes(wantBase))
      out.layers.ide = {
        unpacked: asar.unpacked.length,
        defaults: loc.ok ? loc.path : loc.why,
        local: localExact,
        portDrift: localAnyPort && !localExact,
        badged: (readEntry(asar, '/dist/main.js')?.toString('utf8') || '').includes(BADGE_MARK),
        origBackup: existsSync(cfg.asarOrigPath || ''),
      }
      if (!loc.ok) red(loc.why === 'defaults-module-ambiguous' ? 'defaultsAmbiguous' : 'defaultsMissing', String(loc.hits?.length ?? ''))
      if (localAnyPort && !localExact) red('portDrift', `asar=${consts.join('|')} != ${wantBase}`)
    } catch (e) { red('defaultsMissing', e.message) }
  }

  const hooksJson = join(cfg.geminiHome, 'config', 'hooks.json')
  const hooksRead = existsSync(hooksJson)
    ? (() => { try { return JSON.parse(readFileSync(hooksJson, 'utf8').replace(/^\uFEFF/, '')) } catch { return null } })()
    : null
  out.layers.hooks = {
    file: hooksJson, exists: existsSync(hooksJson), bom: hasBom(hooksJson),
    ours: hooksRead ? Object.keys(hooksRead).filter((k) => k.startsWith('armor-')).length : 0,
    drift: scriptDrift(cfg).filter((d) => d.drift).length,
  }
  if (out.layers.hooks.bom) red('hookBom')
  if (out.layers.hooks.drift) red('hookDrift', String(out.layers.hooks.drift))
  if (out.layers.hooks.exists && out.layers.hooks.ours) {
    try {
      const live = hookLiveness(cfg, { timeoutMs: 3000 }).filter((r) => !r.ok)
      out.layers.hooks.dead = live.length
      if (live.length) red('hookDead', live.map((r) => r.file).join(','))
    } catch { out.layers.hooks.dead = 0 }
  }

  const stamp = readStamp(cfg)
  out.layers.stamp = stamp && Object.keys(stamp.layers || {}).length ? { at: stamp.at, layers: Object.keys(stamp.layers) } : null
  if (out.layers.stamp && prof.ok && out.layers.binary && !out.layers.binary.armored) red('stampDrift')

  const coat = remainingMs(cfg)
  if (coat > 0) red('cooling', Math.ceil(coat / 1000) + 's')

  // Fatal combination: asar already points to localhost but proxy is not running -- IDE will report account error
  if (out.layers.ide?.local && !listening(cfg.divert?.port ?? 50100).listening) {
    red('divertDown', 'asar points to 127.0.0.1:' + (cfg.divert?.port ?? 50100) + ' but proxy is not running')
  }

  out.processes = { app: processRunning('Antigravity.exe').running, ls: processRunning('language_server.exe').running }
  if (out.processes.app) red('appRunning')

  // L0 / L1 read-only health check
  try { out.layers.baseline = baseline.status(cfg) } catch { out.layers.baseline = { pending: 0 } }
  try { out.layers.rules = rules.status(cfg) } catch { out.layers.rules = { pending: 0, notes: ['error'] } }
  try { out.layers.agent = agent.status(cfg) } catch { out.layers.agent = { pending: 0, notes: ['missing'] } }
  if (out.layers.baseline.pending) red('baselinePending', (out.layers.baseline.notes || []).join(','))
  if (out.layers.rules.pending) red('rulesPending', (out.layers.rules.notes || []).join(','))
  // L6 agy CLI layer
  try { out.layers.cli = cli.status(cfg, {}) } catch (e) { out.layers.cli = { pending: 1, notes: ['error:' + e.message], targets: 0 } }
  if (out.layers.cli.pending) red('cliPending', (out.layers.cli.notes || []).slice(0, 2).join(','))
  // Updater freeze status
  try { out.layers.update = updateStatus(cfg) } catch { out.layers.update = { pending: 0, notes: ['error'] } }
  if (out.layers.update.notes?.includes('should-freeze')) red('updateUnfrozen')
  if (out.layers.update.notes?.includes('missing-pristine') && out.layers.update.frozen) red('updateNoPristine')

  // BYOK: if enabled, it uses a separate pipeline; do not flag red, only report note
  try {
    const userData = IS_MAC
      ? join(homedir(), 'Library', 'Application Support', 'Antigravity')
      : IS_WIN
        ? (process.env.APPDATA ? join(process.env.APPDATA, 'Antigravity') : null)
        : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Antigravity')
    out.byok = detectByok(userData)
  } catch { out.byok = { detected: false, hits: [] } }
  return out
}

export function statusLines(s) {
  const L = []
  L.push(`Host      ${s.host.root || '(not found)'}  version=${s.host.version || '?'}`)
  L.push(`Profile   ${s.profile.present ? 'loaded ' + s.profile.version : 'missing (' + s.profile.error + ')'}`)
  const b = s.layers.binary
  L.push(`binary    ${b ? (b.armored ? 'ARMORED' : 'not armored') + `  ${b.shape}  coverable=${b.residual}/${b.total}` : '(not checked)'}`)
  const i = s.layers.ide
  L.push(`ide(asar) ${i ? `${i.local ? 'PATCHED -> 127.0.0.1' : 'original'}  badge=${i.badged ? 'yes' : 'no'}  unpacked=${i.unpacked}  orig=${i.origBackup ? 'yes' : 'no'}` : '(not checked)'}`)
  const h = s.layers.hooks
  L.push(`hooks     ${h.exists ? 'present' : 'missing'}${h.bom ? ' WITH BOM (broken!)' : ''}  ours=${h.ours}/5  drift=${h.drift}`)
  L.push(`Updater   ${s.layers.update?.frozen ? 'frozen' : 'unfrozen'}${s.layers.update?.hasPristine ? ' (pristine snapshot present)' : ''}`)
  L.push(`Stamp     ${s.layers.stamp ? s.layers.stamp.at : 'never applied'}`)
  L.push(`baseline  ${s.layers.baseline?.pending ? 'pending ' + s.layers.baseline.notes.join(',') : 'aligned'}`)
  L.push(`rules     ${s.layers.rules?.pending ? 'pending ' + s.layers.rules.notes.join(',') : 'aligned ' + (s.layers.rules?.bytes ?? '') + 'B'}`)
  if (s.layers.agent && !s.layers.agent.notes?.includes('missing')) {
    L.push(`agent     ${s.layers.agent.pending ? 'pending ' + s.layers.agent.notes.join(',') : 'aligned ' + (s.layers.agent.bytes ?? '') + 'B (native mainAgent)'}`)
  }
  const c = s.layers.cli
  if (c) L.push(`agy CLI   ${c.targets ? `targets=${c.targets}  env=${c.env?.block ? (c.env.pending ? 'pending' : 'diverted') : 'none'}` : 'agy not detected'}`)
  L.push(`Process   app=${s.processes.app ? 'running' : 'stopped'}  ls=${s.processes.ls ? 'running' : 'stopped'}`)
  L.push(`BYOK      ${s.byok?.detected ? 'enabled' : 'not detected'}${s.byok?.detected ? ' (looks like: ' + s.byok.hits[0] + ')' : ''}`)
  if (s.reds.length) {
    L.push('')
    for (const r of s.reds) L.push(`⚠ ${RED_LABEL[r.code] || r.code}${r.detail ? '  [' + r.detail + ']' : ''}`)
  } else L.push('\nAll green')
  const note = byokNote(s.byok)
  if (note) { L.push(''); L.push('ⓘ ' + note) }
  return L
}
