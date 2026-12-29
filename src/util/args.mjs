// Arguments: allowlist only; unknown flags/options throw an error (prevents silent typos like --aply)
export const FLAGS = new Set([
  'apply', 'json', 'force', 'force-foreign', 'dry', 'with-acl', 'clean', 'with-hosts',
  'help', 'version', 'all', 'verbose', 'watchdog', 'lite', 'native', 'accept-all', 'freeze-baseline',
])
export const OPTS = new Set([
  'layer', 'workspaces', 'attempts', 'target', 'gate-mode', 'accept',
  'dir', 'out', 'host', 'patches', 'limit', 'mode', 'port', 'id', 'cdp', 'interval', 'app',
])

export class ArgError extends Error {}

export function parseArgs(argv) {
  const flags = {}
  const opts = {}
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { rest.push(a); continue }
    const body = a.slice(2)
    const eq = body.indexOf('=')
    if (eq > 0) {
      const k = body.slice(0, eq)
      if (!OPTS.has(k)) throw new ArgError(`unknown option --${k}`)
      opts[k] = body.slice(eq + 1)
      continue
    }
    if (FLAGS.has(body)) { flags[body] = true; continue }
    if (OPTS.has(body)) {
      const v = argv[i + 1]
      if (v === undefined || v.startsWith('--')) throw new ArgError(`--${body} needs a value`)
      opts[body] = v
      i++
      continue
    }
    throw new ArgError(`unknown flag --${body}`)
  }
  return { flags, opts, rest }
}

/** Exit code convention: 0 OK · 1 action needed · 2 fatal · 3 skip/cooldown */
export const EXIT = { OK: 0, ACTION: 1, FATAL: 2, SKIP: 3 }

export const USAGE = `agarmor <command> [options]

  status   [--json]                     Full-layer health check
  verify   [--json] [--layer=]          Audit
  doctor   [--json]                     Environment gate
  host probe [--json]                   Host profile / anchor liveness / shape gate
  install  [--apply] [--layer=] [--lite|--native] Layered install (dry-run by default)
  ensure   [--apply] [--force]          Idempotent self-heal
  rollback --layer=                     Single-layer rollback
  uninstall [--apply]                   Full uninstall
  reanchor [--accept=|--accept-all]     Reanchor pipeline
  divert   <start|stop|status|watchdog> Divert proxy (--watchdog starts watchdog)
  hud      <status|reset|start>         Live telemetry HUD & risk circuit-breaker panel (50101)
  rules    <audit|disarm>               Rules injection slot
  armor    <status|edit|reset>          Armor body override slot
  probe    <bank|measure|alive> [--gate-mode=observe|enforce]
  selftest                              Packaging / hook / state-machine self-test

Exit codes: 0 OK · 1 action needed · 2 fatal · 3 skip`
