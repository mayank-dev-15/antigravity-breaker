// install: layered installation, dry-run by default. Computes pending per layer; 0 means noop.
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { loadProfile } from '../host/profile.mjs'
import { processRunning } from '../probe/alive.mjs'
import { ensureFreePort } from '../util/net.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as agent from '../layers/agent.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import * as update from '../layers/update.mjs'
import * as cli from '../layers/cli.mjs'
import { signAppBundle } from '../util/platform.mjs'
import { readStamp, writeStamp } from '../state/stamp.mjs'
import { ownDivertOn } from './divert.mjs'

export const LAYERS = { baseline, rules, agent, hooks, ide, binary, cli, update }

export function parseLayers(opts, flags = {}) {
  if (flags.native) return ['baseline', 'rules', 'agent', 'hooks']
  if (flags.lite) return ['baseline', 'rules', 'hooks']
  if (!opts.layer) return ['baseline', 'rules', 'hooks', 'ide', 'binary', 'cli', 'update']
  const want = String(opts.layer).split(',').map((s) => s.trim()).filter(Boolean)
  for (const w of want) if (!LAYERS[w]) throw new Error('Unknown layer: ' + w + ' (available: ' + Object.keys(LAYERS).join('/') + ')')
  return want
}

export function run(cfg, { flags, opts }) {
  const layers = parseLayers(opts, flags)
  const workspaces = opts.workspaces ? String(opts.workspaces).split(',').filter(Boolean) : []
  const prof = loadProfile(cfg, null, { autoAdapt: Boolean(flags.apply), saveAdapted: Boolean(flags.apply) })
  if (prof.adaptedFrom) log.ok(`profile: auto-reanchored to ${prof.version} (from ${prof.adaptedFrom}, coverage ${(prof.coverage * 100).toFixed(1)}%)`)
  let pending = 0
  let worst = EXIT.OK
  const rows = []

  // Must verify divert port is available before rewriting asar endpoints:
  // If the port is occupied by a third party, rewriting asar will hang (proxy cannot start = login lost).
  // If occupied, bump to a free port and write it back to config so asar and proxy use the same new port.
  if (layers.includes('ide')) {
    return ensurePortThenInstall(cfg, { flags, opts, layers, workspaces, prof, pending, worst, rows })
  }
  return installLayers(cfg, { flags, layers, workspaces, prof, pending, worst, rows })
}

async function ensurePortThenInstall(cfg, ctx) {
  const { flags } = ctx
  // Our own proxy is already running on the configured port -> reuse it directly instead of bumping on conflict (re-running install is normal)
  const own = await ownDivertOn(cfg)
  if (own.ours) {
    log.info('divert: proxy from this directory is already running, reusing port ' + own.port)
    return installLayers(cfg, ctx)
  }
  const r = await ensureFreePort(cfg, { apply: Boolean(flags.apply) })
  if (!r.free) {
    log.error('divert: no free port found (' + (r.error || 'no-free-port') + ') — close the program occupying the port first')
    ctx.worst = EXIT.ACTION
    return installLayers(cfg, ctx)
  }
  if (r.changed) {
    // New port must take effect immediately for subsequent layers in this install
    cfg.divert = { ...(cfg.divert || {}), port: r.port }
    log.warn(`divert: port ${r.previous} is in use -> switching to ${r.port}${flags.apply ? ' (written to config)' : ' (dry-run, not written)'}`)
  } else {
    log.info('divert: port ' + r.port + ' available')
  }
  return installLayers(cfg, ctx)
}

function installLayers(cfg, { flags, layers, workspaces, prof, pending, worst, rows }) {
  let bundleChanged = false
  for (const name of layers) {
    const mod = LAYERS[name]
    const st = (name === 'ide' || name === 'binary')
      ? mod.status(cfg, prof.ok ? prof.profile : null)
      : mod.status(cfg, { workspaces })
    rows.push({ layer: name, pending: st.pending, notes: st.notes })
    pending += st.pending
    if (st.pending === 0) { log.info(`${name}: aligned (noop)`); continue }

    // App should be closed while writing exe/asar; --force bypasses (exe may still be locked and take the locked branch)
    const needsClosed = name === 'ide' || name === 'binary'
    if (needsClosed && processRunning('Antigravity.exe').running && !flags.force) {
      log.warn(`${name}: Antigravity is running -> deferred (--force to bypass)`)
      rows[rows.length - 1].deferred = true
      worst = Math.max(worst, EXIT.ACTION)
      continue
    }

    const r = name === 'update'
      ? mod.freeze(cfg, { apply: flags.apply, withHosts: Boolean(flags['with-hosts']) })
      : mod.install(cfg, {
        apply: flags.apply, workspaces,
        profile: prof.ok ? prof.profile : null,
        force: Boolean(flags.force),
        forceForeign: Boolean(flags['force-foreign']),
      })
    if (r?.reason) {
      rows[rows.length - 1].blocked = r.reason
      if (!['planned'].includes(r.reason)) worst = Math.max(worst, EXIT.ACTION)
    }
    // ide / binary / update modify files inside the .app bundle; must re-sign on macOS after modifying
    if (flags.apply && ['ide', 'binary', 'update'].includes(name) && (r?.changed || r?.ok)) bundleChanged = true
  }

  if (flags.apply && bundleChanged) {
    const s = signAppBundle(cfg)
    if (s.ok) log.ok('sign: ad-hoc re-signed ' + s.bundle)
    else if (!s.skipped) log.error('sign: re-sign failed (app will fail to launch): ' + s.err)
  }

  if (flags.apply && worst === EXIT.OK) {
    const prevLayers = readStamp(cfg)?.layers || {}
    const nextLayers = { ...prevLayers }
    for (const name of layers) {
      if (!nextLayers[name]) nextLayers[name] = { aligned: true, version: prof.version || null }
    }
    writeStamp(cfg, { version: prof.version || null, layers: nextLayers })
  }

  if (flags.json) { console.log(JSON.stringify({ applied: Boolean(flags.apply), pending, rows }, null, 2)); return pending && !flags.apply ? EXIT.ACTION : worst }
  if (!pending) { log.ok('All aligned'); return worst }
  if (!flags.apply) { log.warn(`Pending ${pending} item(s) — add --apply to write`); return EXIT.ACTION }
  log.ok('Applied; run verify to double-check')
  return worst
}
