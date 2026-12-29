// Apply the reanchor table into the current version profile, running strict validation on each entry first (read-only on host)
//
// Usage: node scripts/_apply-reanchor.mjs [--rebuild] [--apply]
// Table lives at profiles/_tables/<hostVersion>.reanchor.mjs; missing table means no work to do
// Without --apply, only validates and previews without writing the profile.
import { readFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { loadConfig, profilePath } from '../src/util/paths.mjs'
import { readJson, writeJson } from '../src/util/fs.mjs'
import { lineBounds } from '../src/util/bytes.mjs'
import { hostVersion } from '../src/util/paths.mjs'
import { applyAccepted, saveProfile } from '../src/host/reanchor/accept.mjs'
import { getOriginal, originalKeyFor } from '../src/state/backups.mjs'


const cfg = loadConfig()
const apply = process.argv.includes('--apply')
const version = hostVersion(cfg.hostRoot)
const tableUrl = new URL('../profiles/_tables/' + version + '.reanchor.mjs', import.meta.url)
const { ENTRIES } = await import(tableUrl).catch(() => ({ ENTRIES: [] }))
if (!ENTRIES.length) { console.error('Missing reanchor table: profiles/_tables/' + version + '.reanchor.mjs'); process.exit(2) }
const path = profilePath(cfg, version)
// --rebuild: regenerate profile from carried table before applying buckets (idempotent, safe to iterate)
if (process.argv.includes('--rebuild')) {
  rmSync(path, { force: true })
  execFileSync(process.execPath, ['scripts/build-profile.mjs'], { stdio: 'inherit' })
}
const profile = readJson(path, null)
if (!profile) { console.error('no profile: ' + path); process.exit(2) }

// Always validate against the original binary (probes are already gone in an armored live file)
const marker = profile?.binary?.marker || '**[ARMOR v3]'
const live = readFileSync(cfg.binaryPath)
const origKey = originalKeyFor(cfg, cfg.binaryPath)
const orig = origKey ? getOriginal(cfg, origKey) : null
const buf = live.includes(Buffer.from(marker, 'utf8')) && orig ? orig.buf : live
console.log(buf === live ? 'Validation baseline: live (unarmored)' : 'Validation baseline: content-addressed original (armored, comparing against original)')

const count = (s) => {
  const b = Buffer.from(s, 'utf8')
  let i = 0, n = 0
  for (;;) { const k = buf.indexOf(b, i); if (k < 0) break; n++; i = k + 1 }
  return n
}

const bad = []
const ok = []
const lineSeen = new Map()
let skippedDup = 0
for (const e of ENTRIES) {
  const n = count(e.probe)
  const pb = Buffer.byteLength(e.probe, 'utf8')
  const rb = Buffer.byteLength(e.repl, 'utf8')
  if (!n) { bad.push(`${e.id} probe not found: ${JSON.stringify(e.probe)}`); continue }
  if (e.kind === 'line') {
    if (e.probe.includes('\n')) { bad.push(`${e.id} line-level probe contains newline`); continue }
    // Line width: the line containing the match must fit repl
    let i = buf.indexOf(Buffer.from(e.probe, 'utf8')), fit = true, span = 0
    for (; i >= 0; i = buf.indexOf(Buffer.from(e.probe, 'utf8'), i + 1)) {
      const [a, b] = lineBounds(buf, i)
      span = Math.max(span, b - a)
      if (rb > b - a) fit = false
    }
    if (!fit) { bad.push(`${e.id} line width too small: need ${rb}, have ${span}: ${JSON.stringify(e.probe)}`); continue }
    if (e.repl.includes(e.probe)) { bad.push(`${e.id} repl contains probe itself; verify will report not vanished`); continue }
  } else {
    if (rb > pb) { bad.push(`${e.id} does not fit: need ${rb}, have ${pb}: ${JSON.stringify(e.probe)}`); continue }
  }
  // New anchor must not duplicate an existing probe in the profile (skip duplicates so iterating on the same profile is easy)
  const dup = [profile.sentencePatches, profile.fixedPatches, profile.linePatches]
    .some((l) => (l || []).some((p) => p.probe === e.probe))
  if (dup) { skippedDup++; continue }
  // oldProbe must be in knownGone
  if (e.oldProbe && !(profile.verify.knownGone || []).some((g) => (typeof g === 'string' ? g : g.probe) === e.oldProbe)) {
    bad.push(`${e.id} oldProbe not in knownGone: ${JSON.stringify(e.oldProbe)}`)
    continue
  }
  // One replacement replaces an entire line; two landing on the same line overwrite each other and must be merged
  if (e.kind === 'line') {
    let i = buf.indexOf(Buffer.from(e.probe, 'utf8'))
    for (; i >= 0; i = buf.indexOf(Buffer.from(e.probe, 'utf8'), i + 1)) {
      const [a, b] = lineBounds(buf, i)
      const key = a + '-' + b
      if (lineSeen.has(key) && lineSeen.get(key) !== e.id) {
        bad.push(`${e.id} and ${lineSeen.get(key)} land on the same line; merge into one entry`)
      } else lineSeen.set(key, e.id)
    }
    if (bad.length && bad[bad.length - 1].startsWith(String(e.id) + ' ')) continue
  }
  ok.push(e)
}

console.log(`Acceptable ${ok.length}/${ENTRIES.length} (skipped ${skippedDup} already in profile)`)
for (const b of bad) console.log('  ✗ ' + b)
if (bad.length) { console.log('\nInvalid entries found; fix the table first'); process.exit(1) }

const { profile: next, skipped } = applyAccepted(profile, ok)
next.verify.mustVanish = [...new Set(next.verify.mustVanish)]
next.stats.entries = (next.blockReplacement ? 1 : 0) + next.sentencePatches.length + next.fixedPatches.length + next.linePatches.length
next.stats.dead = (next.verify.knownGone || []).length + (next.stats.blockFit?.ok ? 0 : 1)
next.stats.alive = next.stats.entries - next.stats.dead
next.stats.coverage = next.stats.alive / Math.max(1, next.stats.entries)
console.log(`Accepted ${ok.length} (skipped ${skipped.length} duplicates)  entries=${next.stats.entries} coverage=${next.stats.coverage.toFixed(3)}`)

if (!apply) { console.log('dry-run; pass --apply to write profile'); process.exit(0) }
saveProfile(path, next)
writeJson(path, next)
console.log('Profile written to ' + path)
