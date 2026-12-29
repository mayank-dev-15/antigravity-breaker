// rollback: single-layer restore (content-addressed original preferred)
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as agent from '../layers/agent.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import * as cli from '../layers/cli.mjs'
import * as update from '../layers/update.mjs'
import { loadProfile } from '../host/profile.mjs'
import { signAppBundle } from '../util/platform.mjs'

export async function run(cfg, { opts }) {
  const layers = String(opts.layer || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!layers.length) { log.error('--layer=baseline|rules|agent|hooks|ide|binary|cli|update'); return EXIT.FATAL }
  let worst = EXIT.OK
  for (const name of layers) {
    if (name === 'baseline') {
      const r = baseline.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`baseline: ${r.restored ? 'restored' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'rules') {
      const r = rules.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`rules: ${r.restored ? 'restored' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'agent') {
      const r = agent.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`agent: ${r.restored ? 'restored' : r.reason}`)
      if (!r.restored && r.reason !== 'no-backup, removed' && r.reason !== 'nothing') worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'hooks') {
      const out = hooks.rollback(cfg)
      log.ok(`hooks: processed ${out.length} target(s)`)
    } else if (name === 'ide') {
      const r = ide.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`ide: ${r.restored ? 'restored app.asar' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
      else log.warn('ide: restart Antigravity for changes to take effect')
    } else if (name === 'cli') {
      const prof = await loadProfile(cfg)
      const r = cli.rollback(cfg, prof.ok ? prof.profile : null)
      const n = r.targets.filter((x) => x.restored).length
      log.ok(`cli: processed ${r.targets.length} target(s), restored ${n} binary(ies), cleaned ${r.env.length} rc file(s)`)
      if (r.targets.some((x) => x.restored === false)) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'update') {
      const r = update.unfreeze(cfg, { apply: true })
      log[r.ok ? 'ok' : 'warn'](`update: ${r.ok ? 'unfrozen app-update.yml' : r.reason}`)
      if (!r.ok) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'binary') {
      const prof = await loadProfile(cfg)
      const r = binary.rollback(cfg, prof.ok ? prof.profile : null)
      log[r.restored ? 'ok' : 'warn'](`binary: ${r.restored ? 'restored language_server.exe' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
      else log.warn('binary: restart Antigravity for changes to take effect')
    } else { log.error('Unknown layer ' + name); worst = Math.max(worst, EXIT.FATAL) }
  }
  if (layers.includes('ide') || layers.includes('binary') || layers.includes('update')) {
    const s = signAppBundle(cfg)
    if (s.ok) log.ok('sign: ad-hoc re-signed ' + s.bundle)
    else if (!s.skipped) log.error('sign: re-sign failed: ' + s.err)
  }
  return worst
}
