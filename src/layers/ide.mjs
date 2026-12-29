// L3 asar layer: constant rewrite + repack (always starts from .armor-orig original)
import { existsSync, readFileSync, renameSync, copyFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWrite, copyAtomic, readText, sha256 } from '../util/fs.mjs'
import { log } from '../util/log.mjs'
import { IS_MAC, appBundleOf } from '../util/platform.mjs'
import { openAsar, readEntry } from '../host/asar/read.mjs'
import { packAsar, assertCanPack } from '../host/asar/pack.mjs'
import { verifyPacked } from '../host/asar/verify.mjs'
import { locateDefaultsModule, rewriteEndpoints, constantsOf } from '../host/asar/rewrite.mjs'
import { injectBadge, badgeMatchesWatermark, MARK as BADGE_MARK } from './badge.mjs'

const localBase = (cfg) => `http://127.0.0.1:${cfg.divert.port}`

/**
 * macOS-specific: Electron's AsarIntegrity verification.
 * In Info.plist, ElectronAsarIntegrity['Resources/app.asar'].hash = SHA256(asar header JSON bytes [16, 16+jsonLen)).
 * If it mismatches, Electron rejects loading before main.js even runs (independent of code signing, checked prior to signature).
 * Windows builds lack this check, so upstream ide layer doesn't handle it; on macOS repacking must sync plist or the app silently fails to launch.
 * Compute new plist text and verify the replacement actually matched before writing asar — abort whole layer on mismatch.
 */
export function planAsarIntegritySync(cfg, asarBuf) {
  if (!IS_MAC || !cfg.hostRoot) return null
  const plist = join(appBundleOf(cfg.hostRoot), 'Contents', 'Info.plist')
  if (!existsSync(plist)) return null
  let hash
  try {
    const jsonLen = asarBuf.readUInt32LE(12)
    hash = sha256(asarBuf.subarray(16, 16 + jsonLen))
  } catch { return { err: 'asar header unreadable' } }
  const text = readText(plist)
  const re = /(<key>Resources\/app\.asar<\/key>[\s\S]*?<key>hash<\/key>\s*<string>)[0-9a-fA-F]{64}(<\/string>)/
  if (!re.test(text)) return { err: 'ElectronAsarIntegrity hash entry not found in Info.plist' }
  return { plist, text: text.replace(re, '$1' + hash + '$2'), hash }
}

function applyIntegritySync(plan) {
  if (!plan) return
  atomicWrite(plan.plist, plan.text)
  log.ok('ide: Info.plist ElectronAsarIntegrity synced ' + plan.hash.slice(0, 12) + '…')
}

export function status(cfg, profile) {
  if (!existsSync(cfg.asarPath)) return { layer: 'ide', pending: 1, notes: ['asar-missing'] }
  const hasOrig = existsSync(cfg.asarOrigPath)
  let asar
  try { asar = openAsar(cfg.asarPath) } catch (e) { return { layer: 'ide', pending: 1, notes: ['unreadable:' + e.message] } }
  const spec = profile?.asar?.defaultsModule || {}
  const loc = locateDefaultsModule(asar, spec)
  if (!loc.ok) return { layer: 'ide', pending: 1, notes: [loc.why] }
  const consts = constantsOf(readEntry(asar, loc.path).toString('utf8'))
  // Port must also match: if divert shifted ports after asar was written, asar still points to the old port;
  // checking only "127.0.0.1:" would falsely report aligned and break account requests.
  const base = localBase(cfg)
  const isLocal = consts.length > 0 && consts.every((c) => c.includes(base))
  const localAnyPort = consts.length > 0 && consts.every((c) => c.includes('127.0.0.1:'))
  const mainText = readEntry(asar, '/dist/main.js')?.toString('utf8') || ''
  const badged = mainText.includes(BADGE_MARK)
  const wantWm = cfg.watermark?.enabled === true
  const notes = []
  if (!isLocal && localAnyPort) notes.push('port-drift')
  else if (!isLocal) notes.push('points-at-google')
  if (cfg.badge?.enabled && !badged) notes.push('badge-missing')
  else if (cfg.badge?.enabled && badged && !badgeMatchesWatermark(mainText, wantWm)) notes.push('watermark-drift')
  if (!hasOrig && isLocal) notes.push('missing-original-backup')
  if (asar.unpacked.length === 0) notes.push('unpacked-lost')
  return { layer: 'ide', pending: notes.length, notes, local: isLocal, badged, unpacked: asar.unpacked.length, hasOrig }
}

/** Prepare read-only source from original (or current live as original if live hasn't been modified yet) */
function sourceFor(cfg) {
  if (existsSync(cfg.asarOrigPath)) return { path: cfg.asarOrigPath, pristine: true }
  const cur = openAsar(cfg.asarPath)
  const spec = { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'] }
  const loc = locateDefaultsModule(cur, spec)
  const local = loc.ok && constantsOf(readEntry(cur, loc.path).toString('utf8')).some((c) => c.includes('127.0.0.1:'))
  return { path: cfg.asarPath, pristine: !local }
}

/**
 * Third-party patch preservation (Issue #46: e.g. third-party localization plugins modifying UI/NLS files in app.asar):
 * Compare factory original origAsar against liveAsar on disk; except for modules we own (lsDefaults / main.js),
 * carry any byte-hash-changed entries into this repack's overrides so installing/upgrading never clobbers localization packs.
 */
export function collectThirdPartyOverrides(origAsar, liveAsar, ownPaths = new Set()) {
  const preserved = new Map()
  if (!origAsar || !liveAsar) return preserved
  for (const e of origAsar.packed) {
    if (ownPaths.has(e.path)) continue
    const origBuf = readEntry(origAsar, e.path)
    const liveBuf = readEntry(liveAsar, e.path)
    if (!origBuf || !liveBuf) continue
    if (origBuf.length !== liveBuf.length || sha256(origBuf) !== sha256(liveBuf)) {
      preserved.set(e.path, Buffer.from(liveBuf))
    }
  }
  return preserved
}

export function install(cfg, { apply = false, profile = null } = {}) {
  const st = status(cfg, profile)
  if (st.pending === 0) { log.info('ide: already local (noop)'); return { changed: false } }
  if (st.notes.includes('asar-missing')) { log.error('ide: app.asar does not exist'); return { changed: false, reason: 'missing' } }

  const src = sourceFor(cfg)
  if (!src.pristine) {
    log.error('ide: current asar already points to localhost but lacks original backup — rollback --layer=ide needs original; restore backup first')
    return { changed: false, reason: 'missing-original-backup' }
  }
  const asar = openAsar(src.path)
  assertCanPack(asar)
  const spec = profile?.asar?.defaultsModule || {}
  const loc = locateDefaultsModule(asar, spec)
  if (!loc.ok) { log.error('ide: ' + loc.why + ' (' + (loc.hits || []).length + ' candidates)'); return { changed: false, reason: loc.why } }
  const rw = rewriteEndpoints(asar, { modulePath: loc.path, base: localBase(cfg) })
  if (!rw.ok) { log.error('ide: rewrite failed ' + rw.why); return { changed: false, reason: rw.why } }

  log.info(`ide: module ${loc.path}  ${rw.before.join(' | ')} → ${rw.after.join(' | ')}`)
  const overrides = new Map([[loc.path, rw.override]])

  if (cfg.badge?.enabled) {
    const bd = injectBadge(asar, undefined, { watermark: cfg.watermark?.enabled === true })
    if (!bd.ok) log.warn('ide: badge injection failed ' + bd.why)
    else if (bd.changed) { overrides.set(bd.path, bd.override); log.info('ide: badge prepared (' + bd.path + ')') }
    else log.info('ide: badge already present')
  }

  // If user installed third-party localization/theme patches on armored app.asar, preserve non-conflicting entries (Issue #46)
  if (cfg.ide?.preserveThirdParty !== false && src.path === cfg.asarOrigPath && existsSync(cfg.asarPath)) {
    try {
      const liveAsar = openAsar(cfg.asarPath)
      const ownPaths = new Set([loc.path, '/dist/main.js'])
      const thirdParty = collectThirdPartyOverrides(asar, liveAsar, ownPaths)
      if (thirdParty.size > 0) {
        for (const [p, b] of thirdParty) overrides.set(p, b)
        log.info(`ide: detected third-party patches (e.g. localization), losslessly preserved ${thirdParty.size} files`)
      }
    } catch { /* fall back to pristine original if live is corrupted */ }
  }
  const { buf, packedCount, unpackedCount } = packAsar(asar, overrides)
  log.info(`ide: packed=${packedCount} unpacked=${unpackedCount} size ${asar.size} → ${buf.length}`)
  if (!apply) return { changed: false, planned: true }

  const tmp = cfg.asarPath + '.new'
  atomicWrite(tmp, buf)
  const v = verifyPacked(asar, tmp, { host: cfg.hostRoot, overrides, expectVersion: profile?.hostVersion || null })
  if (!v.ok) {
    log.error('ide: host verification failed — ' + v.reasons.join(', '))
    return { changed: false, reason: 'verify-failed', reasons: v.reasons, tmp }
  }
  log.ok('ide: all four self-checks passed')
  // macOS: asar header changed, so Info.plist integrity hash must be synced (plan first; abort if uncomputable)
  const integ = planAsarIntegritySync(cfg, buf)
  if (integ?.err) {
    log.error('ide: macOS AsarIntegrity sync plan failed, aborting write: ' + integ.err)
    return { changed: false, reason: 'asar-integrity-sync' }
  }
  if (!existsSync(cfg.asarOrigPath)) copyAtomic(src.path, cfg.asarOrigPath)
  // Running Electron locks app.asar: rename returns EPERM. Try rename, then overwrite copy;
  // if both fail, leave artifact at app.asar.new and instruct user to close app then run `ensure --apply`.
  try {
    renameSync(tmp, cfg.asarPath)
    applyIntegritySync(integ)
    log.ok('ide: wrote app.asar (original ' + cfg.asarOrigPath + ')')
    if (cfg.badge?.enabled) log.info('ide: badge ships with asar; verify after restart via agarmor badge check (or badge push if missing)')
    return { changed: true, bytes: buf.length }
  } catch {
    try {
      copyFileSync(tmp, cfg.asarPath)
      rmSync(tmp, { force: true })
      applyIntegritySync(integ)
      log.ok('ide: overwrote app.asar')
      return { changed: true, bytes: buf.length, via: 'copy' }
    } catch {
      const keep = cfg.asarPath + '.new'
      try { renameSync(tmp, keep) } catch {}
      log.warn('ide: app is locking app.asar, write failed — artifact staged at ' + keep)
      log.warn('ide: quit Antigravity completely and run agarmor ensure --apply to finish')
      return { changed: false, reason: 'pending-restart', staged: keep }
    }
  }
}

export function rollback(cfg) {
  if (!existsSync(cfg.asarOrigPath)) return { restored: false, reason: 'no-original-backup' }
  // Running Electron locks asar: rename returns EPERM, fall back to overwrite copy
  const restore = () => {
    try { copyAtomic(cfg.asarOrigPath, cfg.asarPath) }
    catch { copyFileSync(cfg.asarOrigPath, cfg.asarPath) }
    // Original (=factory) header hash is computable: sync plist hash back after restoring asar, or launch fails integrity check
    const integ = planAsarIntegritySync(cfg, readFileSync(cfg.asarPath))
    if (integ?.err) log.warn('ide: post-restore AsarIntegrity sync failed: ' + integ.err)
    else applyIntegritySync(integ)
    return { restored: true }
  }
  try { return restore() }
  catch (e) { return { restored: false, reason: 'locked:' + e.code } }
}
