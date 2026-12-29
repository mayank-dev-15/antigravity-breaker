// uninstall: fixed reverse order — binary -> asar -> rules -> hooks -> baseline -> stop proxy -> clear stamp
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { clearStamp, readStamp } from '../state/stamp.mjs'
import { loadProfile } from '../host/profile.mjs'
import { isRunning, launchApp } from '../util/launch.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as agent from '../layers/agent.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import * as cli from '../layers/cli.mjs'
import * as update from '../layers/update.mjs'
import { stopDivert } from './divert.mjs'
import { signAppBundle } from '../util/platform.mjs'

export async function run(cfg, { flags }) {
  const prof = await loadProfile(cfg)
  const plan = ['binary', 'agy-cli', 'asar', 'update', 'rules', 'agent', 'hooks', 'baseline', 'stop-proxy', 'clear-stamp']
  log.info('Uninstall order: ' + plan.join(' -> '))
  if (!flags.apply) { log.warn('dry-run; add --apply to execute'); return EXIT.ACTION }

  const appRunning = isRunning()
  if (appRunning) {
    log.warn('App is running: binary layer may still be locked; failures will be reported instead of silenced')
  }

  const b = binary.rollback(cfg, prof.ok ? prof.profile : null)
  log[b.restored ? 'ok' : 'warn']('binary: ' + (b.restored ? 'restored' : b.reason))

  const c = cli.rollback(cfg, prof.ok ? prof.profile : null)
  log.ok('agy-cli: restored ' + c.targets.filter((x) => x.restored).length + ' binary(ies), cleaned env in ' + c.env.length + ' rc file(s)')

  const a = ide.rollback(cfg)
  log[a.restored ? 'ok' : 'warn']('asar: ' + (a.restored ? 'restored' : a.reason))

  const u = cfg.hostRoot ? update.unfreeze(cfg, { apply: true }) : { ok: false, reason: 'host-missing' }
  log[u.ok ? 'ok' : 'warn']('update: ' + (u.ok ? 'unfrozen' : u.reason))

  const r = rules.rollback(cfg)
  log[r.restored ? 'ok' : 'warn']('rules: ' + (r.restored ? 'restored' : r.reason))

  const ag = agent.rollback(cfg)
  if (ag.restored || ag.reason === 'no-backup, removed') log.ok('agent: ' + (ag.restored ? 'restored' : 'cleaned'))

  const h = hooks.rollback(cfg)
  log.ok('hooks: processed ' + h.length + ' target(s)')

  const bl = baseline.rollback(cfg)
  log[bl.restored ? 'ok' : 'warn']('baseline: ' + (bl.restored ? 'restored' : bl.reason))

  await stopDivert(cfg)
  log.ok('divert: stopped')

  // macOS: restoring files inside the bundle != restoring signature; must ad-hoc re-sign before the app can launch again
  const s = signAppBundle(cfg)
  if (s.ok) log.ok('sign: ad-hoc re-signed ' + s.bundle)
  else if (!s.skipped) log.error('sign: re-sign failed: ' + s.err)

  clearStamp(cfg)
  log.ok('Stamp cleared')
  log.warn('Restart Antigravity to return to the unarmored state')
  return EXIT.OK
}
