// S2-S5 placeholder: explicitly state "not implemented yet" instead of pretending
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'

const PLAN = {
  install: 'S2/S3/S4 — layered install (dry-run by default)',
  ensure: 'S4 — idempotent self-healing',
  rollback: 'S4 — layered rollback',
  uninstall: 'S5 — full reverse uninstall',
  reanchor: 'S4 — reanchor pipeline',
  divert: 'S3 — local diversion',
  rules: 'S2 — rule injection slot',
  armor: 'S2 — armor body override slot',
}

export function run(cfg, cmd, { flags }) {
  const stage = PLAN[cmd] || 'unknown'
  log.warn(`${cmd}: not implemented yet (${stage})`)
  log.info('Ready: status / verify / doctor / host probe / probe bank|measure|alive / selftest')
  return flags.json ? console.log(JSON.stringify({ cmd, implemented: false, stage })) : EXIT.ACTION
}
