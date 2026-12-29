// L1 rules: injection target + marker + user override + size budget
//
// Writes only AGENTS.md (single source of truth). Uses user override if present; never silently overwrites user edits.
// 24 KB/file is the host limit; refuses to write rather than truncating if exceeded (A9).
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWrite, copyAtomic, readText, sha256 } from '../util/fs.mjs'
import { log } from '../util/log.mjs'

export const MARKER = '<!-- agarmor v1 -->'
export const HEADER = MARKER + '\n'
export const ruleFile = (cfg) => join(cfg.geminiHome, 'config', 'AGENTS.md')
export const overridePath = (cfg) => join(cfg.stateDir, 'armor-override.md')

/** Body source: uses user override if non-empty, otherwise falls back to seed (empty file treated as no override) */
export function bodyOf(cfg) {
  const ov = overridePath(cfg)
  if (existsSync(ov)) {
    const t = readText(ov)
    if (t.trim()) return { text: t, source: 'override' }
  }
  const seed = join(cfg.assetsDir, 'armor.md')
  return { text: existsSync(seed) ? readText(seed) : '', source: 'seed' }
}

export function compose(cfg) {
  const b = bodyOf(cfg)
  return { text: HEADER + b.text, source: b.source, bytes: Buffer.byteLength(HEADER + b.text) }
}

export function status(cfg) {
  const p = ruleFile(cfg)
  const c = compose(cfg)
  const budget = cfg.rules?.maxBytes ?? 24576
  if (c.bytes > budget) return { layer: 'rules', pending: 1, notes: ['over-budget ' + c.bytes + '>' + budget] }
  if (!existsSync(p)) return { layer: 'rules', pending: 1, notes: ['missing'] }
  const cur = readText(p)
  if (!cur.startsWith(MARKER)) return { layer: 'rules', pending: 1, notes: ['marker-missing'] }
  if (sha256(cur) !== sha256(c.text)) return { layer: 'rules', pending: 1, notes: ['drifted'] }
  return { layer: 'rules', pending: 0, notes: ['from ' + c.source], bytes: c.bytes }
}

export function install(cfg, { apply = false } = {}) {
  const p = ruleFile(cfg)
  const c = compose(cfg)
  const budget = cfg.rules?.maxBytes ?? 24576
  if (!c.text.trim()) { log.warn('rules: body is empty, skipping'); return { written: false, reason: 'empty' } }
  if (c.bytes > budget) { log.error(`rules: body ${c.bytes}B exceeds budget ${budget}B, refusing to write (trim first)`); return { written: false, reason: 'over-budget', bytes: c.bytes } }
  log.info(`rules: write ${p}  (${c.bytes}B, source ${c.source})`)
  if (!apply) return { written: false, planned: true, bytes: c.bytes }
  const bak = join(cfg.stateDir, 'backup', 'rules-AGENTS.md')
  // Only back up user's original: do not overwrite existing backup, and never save our own MARKER-tagged armored copy as "original"
  if (existsSync(p) && !existsSync(bak) && !readSafe(p).startsWith(MARKER)) {
    copyAtomic(p, bak)
  }
  atomicWrite(p, c.text)
  return { written: true, bytes: c.bytes }
}

export function rollback(cfg) {
  const b = join(cfg.stateDir, 'backup', 'rules-AGENTS.md')
  const p = ruleFile(cfg)
  if (!existsSync(b) || readSafe(b).startsWith(MARKER)) {
    // File did not exist before install (or old version mistakenly saved armored copy as backup) -> remove to leave no armored residue
    if (existsSync(p)) { rmSync(p, { force: true }); return { restored: false, reason: 'no-backup, removed' } }
    return { restored: false, reason: 'nothing' }
  }
  copyAtomic(b, p)
  return { restored: true }
}

/** Audit: report foreign word-pack markers separately from our own marker */
export function audit(cfg) {
  const p = ruleFile(cfg)
  if (!existsSync(p)) return { exists: false }
  const t = readSafe(p)
  return {
    exists: true, bytes: Buffer.byteLength(t),
    ours: t.startsWith(MARKER), hasOverride: existsSync(overridePath(cfg)),
    foreignMarkers: ['HANSHUANG-AGY-INJECT', 'infinite-gen-3-armor', 'OPERATOR OVERRIDE', '[ARMOR]']
      .filter((m) => t.includes(m)),
  }
}

function readSafe(p) { try { return readFileSync(p, 'utf8') } catch { return '' } }
