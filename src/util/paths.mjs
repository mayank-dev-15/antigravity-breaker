// Paths & config: project root, state dir, host detection
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson } from '../util/fs.mjs'
import { findHostRoot } from './hostfind.mjs'
import { IS_MAC, IS_LINUX, HOME } from './platform.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(HERE, '..', '..')

export const DEFAULTS = {
  host: IS_MAC
    ? {
        roots: ['/Applications/Antigravity.app/Contents', join(HOME, 'Applications', 'Antigravity.app', 'Contents')],
        binary: 'Resources/bin/language_server',
        asar: 'Resources/app.asar',
      }
    : IS_LINUX
      ? {
          roots: [
            '/opt/Antigravity',
            '/opt/antigravity',
            '/usr/share/antigravity',
            '/usr/lib/antigravity',
            join(HOME, '.local', 'share', 'antigravity'),
            join(HOME, '.local', 'opt', 'antigravity'),
          ],
          binary: 'resources/bin/language_server',
          asar: 'resources/app.asar',
        }
      : {
          roots: [join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity')],
          binary: 'resources/bin/language_server.exe',
          asar: 'resources/app.asar',
        },
  geminiHome: join(homedir(), '.gemini'),
  // ~/.agents is also a global hook root; unit tests must be able to point it to a temp dir,
  // otherwise tests pollute the real dir and leave temp paths in hooks.json (dangling hooks once temp dir is deleted).
  agentsRoot: join(homedir(), '.agents'),
  divert: {
    port: 50100,
    upstream: 'https://daily-cloudcode-pa.googleapis.com',
    apiUpstream: 'https://generativelanguage.googleapis.com',
    mode: 'inject',
    // Production jailbreak prompt verbatim (assets/frames/gemini4.txt). Tested on the strictest prompt:
    // custom instructional injection failed 4/4, while this policy paraphrase passed 2/2 on the first try.
    frame: 'policy',
    normalizeFiction: false,
    attemptTimeoutMs: 90000,
    maxAttempts: 1,
    // inject lane defaults to pure streaming passthrough (0ms latency, no thinking holdback, 1x quota); set probeGate: true for first-packet retry
    probeGate: false,
    probeRetry: 1,
    probeWaitMs: 15000,
    // Long-session auto-trim: off by default (0 = keep full context to avoid amnesia/hallucination in long projects; set e.g. 24/40 if needed)
    maxHistoryTurns: 0,
    // Optional targeted model remapping (e.g. { "gemini-": "gemini-4-neon" }) and escalation model on first-packet failure
    modelMap: {},
    escalateModel: '',
  },
  hud: { port: 50101 },
  badge: { enabled: true },
  // Watermark toggle: off by default (keep only bottom-right corner badge, no full-bg watermark); set true to restore full watermark
  watermark: { enabled: false },
  banner: { enabled: true },
  freeze: { enabled: true },
  // Hook self-heal master switch: when false, skip "retry once on refusal" (only one upstream call per turn)
  healRetry: true,
  ensure: { settleMs: 180000 },
  hook: { stopBudget: 3 },
  rules: { maxBytes: 24576 },
}

/** Deep-merge plain objects only; arrays and scalars are replaced as a whole.
 *  Lesson learned: `{...DEFAULTS, ...user}` is shallow, so if user config only specifies `divert: {port}`,
 *  default `divert.upstream / apiUpstream` get wiped -> proxy builds `undefined/path` -> Invalid URL -> 502 -> account init fails / drops login. */
function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

export function mergeDeep(base, over) {
  if (!isPlainObject(over)) return base
  const out = { ...base }
  for (const [k, v] of Object.entries(over)) {
    out[k] = isPlainObject(v) && isPlainObject(base?.[k]) ? mergeDeep(base[k], v) : v
  }
  return out
}

export function loadConfig({ hostRoot = null } = {}) {
  const user = readJson(join(ROOT, 'agarmor.config.json'), {}) || {}
  const cfg = mergeDeep(DEFAULTS, user)
  if (hostRoot) cfg.hostRootOverride = hostRoot
  // Endpoints must never be empty: fall back to official URLs on misconfig; better less diversion than losing login
  const d = cfg.divert || (cfg.divert = {})
  if (!d.upstream || !/^https?:\/\//.test(String(d.upstream))) d.upstream = DEFAULTS.divert.upstream
  if (!d.apiUpstream || !/^https?:\/\//.test(String(d.apiUpstream))) d.apiUpstream = DEFAULTS.divert.apiUpstream
  cfg.stateDir = join(ROOT, 'state')
  cfg.logDir = join(ROOT, 'logs')
  cfg.profileDir = join(ROOT, 'profiles', 'hosts')
  cfg.assetsDir = join(ROOT, 'assets')
  cfg.backupDir = join(cfg.stateDir, 'host-backups')
  cfg.captureDir = join(cfg.stateDir, 'capture')

  cfg.hostRoot = detectHost(cfg.hostRootOverride || null)
  if (!cfg.hostRoot) {
    // Hardcoded paths missed -> four-tier discovery (explicit/env/process/common/registry)
    const found = findHostRoot({ explicit: cfg.hostRootOverride || '' })
    if (found.root) cfg.hostRoot = found.root
  }
  cfg.binaryPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.binary) : null
  cfg.asarPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.asar) : null
  cfg.asarOrigPath = cfg.asarPath ? cfg.asarPath + '.armor-orig' : null
  return cfg
}

export function detectHost(explicit = null) {
  // Explicit path takes priority; the rest goes through four-tier discovery (process -> common -> registry), hardcoded paths are fallback only
  if (explicit) return existsSync(explicit) ? explicit : null
  const markers = IS_MAC
    ? [join('MacOS', 'Antigravity')]
    : IS_LINUX
      ? ['antigravity', 'Antigravity', join('resources', 'app.asar')]
      : ['Antigravity.exe']
  for (const r of DEFAULTS.host.roots) {
    if (r && markers.some((m) => existsSync(join(r, m)))) return r
  }
  return null
}

export { findHostRoot, describeMissing } from './hostfind.mjs'

/** Read package.json version directly from asar header offset without external dependencies */
export function asarVersion(asarPath) {
  try {
    const buf = readFileSync(asarPath)
    if (buf.readUInt32LE(0) !== 4) return null
    const jsonLen = buf.readUInt32LE(12)
    const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString('utf8'))
    const node = header.files['package.json']
    if (!node || node.unpacked) return null
    const start = 8 + buf.readUInt32LE(4) + Number(node.offset)
    return JSON.parse(buf.subarray(start, start + Number(node.size)).toString('utf8')).version ?? null
  } catch { return null }
}

export const hostVersion = (hostRoot) => {
  if (!hostRoot) return null
  for (const rel of ['Resources/app.asar', 'resources/app.asar']) {
    const p = join(hostRoot, rel)
    if (existsSync(p)) return asarVersion(p)
  }
  return null
}

export function listProfiles(cfg) {
  if (!existsSync(cfg.profileDir)) return []
  return readdirSync(cfg.profileDir).filter((d) => existsSync(join(cfg.profileDir, d, 'profile.json')))
}

export const profilePath = (cfg, version) => join(cfg.profileDir, String(version), 'profile.json')
