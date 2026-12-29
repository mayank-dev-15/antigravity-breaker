// Updater freeze: point app-update.yml to 127.0.0.1:1 so auto-updates fail and armor won't be wiped by version upgrades
//
// Three hard-earned lessons from reference package, all preserved:
//  1) Create PRISTINE only once — on a second freeze yml is already frozen; backing it up then would overwrite factory state
//  2) Remove read-only attribute before writing (lock added by previous freeze)
//  3) Read-back verify after writing; report immediately on fake freeze
import { cpSync, existsSync, rmSync, unlinkSync, chmodSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { atomicWrite, copyAtomic, readText, sha256 } from '../util/fs.mjs'
import { globalBackupDir } from '../state/backups.mjs'
import { log } from '../util/log.mjs'
import { IS_MAC, IS_WIN, IS_LINUX, HOME } from '../util/platform.mjs'

export const FROZEN_URL = 'http://127.0.0.1:1/manifest/'
const FROZEN_RE = /^url:\s*http:\/\/127\.0\.0\.1/m
const UPDATE_DOMAIN = 'antigravity-hub-auto-updater-974169037036.us-central1.run.app'
const HOSTS_MARK = '# AG-ARMOR freeze'

/** app-update.yml: under resources/ on Windows, Resources/ on macOS; probe both cases */
export const ymlPath = (cfg) => {
  const cands = IS_MAC
    ? [join(cfg.hostRoot || '', 'Resources', 'app-update.yml'), join(cfg.hostRoot || '', 'resources', 'app-update.yml')]
    : [join(cfg.hostRoot || '', 'resources', 'app-update.yml')]
  return cands.find((p) => existsSync(p)) || cands[0]
}
const pristinePath = (cfg) => join(cfg.stateDir, 'update-freeze-PRISTINE', 'app-update.yml.orig')
/** User-level global snapshot: recover factory app-update.yml when installing/uninstalling across extracted directories */
export const globalPristinePath = (cfg) => join(
  globalBackupDir(),
  'update-pristine',
  sha256(Buffer.from(ymlPath(cfg).toLowerCase())).slice(0, 16) + '.yml.orig',
)
const siblingPristinePath = (cfg) => ymlPath(cfg) + '.armor-orig'

function findPristine(cfg) {
  for (const p of [pristinePath(cfg), globalPristinePath(cfg), siblingPristinePath(cfg)]) {
    if (!existsSync(p)) continue
    try {
      if (!FROZEN_RE.test(readText(p))) return p
    } catch {}
  }
  return null
}
const pendingDir = (cfg) => IS_MAC
  ? join(HOME, 'Library', 'Caches', 'com.google.antigravity.ShipIt', 'pending')
  : IS_LINUX
    ? join(process.env.XDG_CACHE_HOME || join(HOME, '.cache'), 'antigravity-updater', 'pending')
    : join(process.env.LOCALAPPDATA || '', 'antigravity-updater', 'pending')
const hostsPath = () => (!IS_WIN) ? '/etc/hosts' : join(process.env.WINDIR || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')

export function status(cfg) {
  const p = ymlPath(cfg)
  if (!existsSync(p)) return { layer: 'update', pending: 0, frozen: null, notes: ['yml-missing'] }
  const t = readText(p)
  const frozen = FROZEN_RE.test(t)
  const hasPristine = Boolean(findPristine(cfg))
  const want = cfg.freeze?.enabled !== false
  const notes = []
  if (frozen) notes.push('frozen')
  if (!frozen && want) notes.push('should-freeze')
  if (frozen && !hasPristine) notes.push('missing-pristine')
  return { layer: 'update', pending: FROZEN_RE.test(t) === Boolean(want) ? (hasPristine || !want ? 0 : 1) : 1, frozen, hasPristine, notes }
}

function setReadonly(p, ro) {
  if (!IS_WIN) {
    try { chmodSync(p, ro ? 0o444 : 0o644); return true } catch { return false }
  }
  try {
    // Windows: toggle attribute (Node has no chmod read-only semantics, must use attrib)
    execFileSync('attrib', [ro ? '+R' : '-R', p], { stdio: 'ignore', windowsHide: true })
    return true
  } catch { return false }
}

export function freeze(cfg, { apply = false, withHosts = false, withAcl = false } = {}) {
  const p = ymlPath(cfg)
  if (!existsSync(p)) { log.error('update: app-update.yml does not exist'); return { ok: false, reason: 'yml-missing' } }

  setReadonly(p, false)
  const orig = readText(p)
  const alreadyFrozen = FROZEN_RE.test(orig)

  // PRISTINE: create only when unfrozen and no snapshot exists yet; never overwrite once created; also save to user global store for cross-dir upgrades
  const pr = pristinePath(cfg)
  const gpr = globalPristinePath(cfg)
  const found = findPristine(cfg)
  if (!found) {
    if (alreadyFrozen) log.warn('update: yml is already frozen, cannot determine factory original, skipping PRISTINE creation')
    else {
      log.info('update: creating factory snapshot ' + pr)
      if (apply) {
        copyAtomic(p, pr)
        try { copyAtomic(p, gpr) } catch {}
      }
    }
  } else {
    if (apply && !existsSync(pr)) { try { copyAtomic(found, pr) } catch {} }
    if (apply && !existsSync(gpr)) { try { copyAtomic(found, gpr) } catch {} }
    log.info('update: factory snapshot already exists (authoritative unfreeze source unchanged)')
  }

  const next = orig.replace(/^url:.*$/m, 'url: ' + FROZEN_URL)
  const finalText = next === orig && !/^url:/m.test(orig) ? orig.trimEnd() + '\nurl: ' + FROZEN_URL + '\n' : next
  log.info('update: freeze target url=' + FROZEN_URL)
  if (!apply) return { ok: true, planned: true }

  atomicWrite(p, finalText)
  const back = readText(p)
  if (!FROZEN_RE.test(back)) { log.error('update: read-back verify failed (may be locked/reverted)'); return { ok: false, reason: 'readback-failed' } }
  log.ok('update: read-back verify passed')
  setReadonly(p, true)

  // Move pending installer away to prevent silent install on next launch
  const pend = pendingDir(cfg)
  if (existsSync(pend)) {
    const dst = join(cfg.stateDir, 'update-freeze-pending', String(Date.now()))
    try { copyAtomicDir(pend, dst); rmSync(pend, { recursive: true, force: true }); log.ok('update: pending moved -> ' + dst) } catch (e) { log.warn('update: failed to move pending ' + e.message) }
  }

  if (withHosts) blockUpdateHost({ apply })
  if (withAcl) denyWrite(p, { apply })
  return { ok: true, frozen: true }
}

/** Optional hardening: point update domain to 127.0.0.1 in hosts (requires admin; warns if non-admin) */
export function blockUpdateHost({ apply = false } = {}) {
  const hosts = hostsPath()
  if (!existsSync(hosts)) { log.warn('update: hosts not found, skipping'); return { ok: false, reason: 'no-hosts' } }
  const cur = readText(hosts)
  if (cur.includes(UPDATE_DOMAIN)) { log.info('update: hosts already blocks domain (idempotent)'); return { ok: true, already: true } }
  if (!apply) { log.info('update: pending hosts entry -> 127.0.0.1 ' + UPDATE_DOMAIN); return { ok: true, planned: true } }
  try {
    atomicWrite(hosts, cur.trimEnd() + '\n127.0.0.1 ' + UPDATE_DOMAIN + ' ' + HOSTS_MARK + '\n')
    log.ok('update: hosts blocked update domain')
    return { ok: true, changed: true }
  } catch (e) {
    log.warn('update: failed to write hosts (likely non-admin) ' + e.message)
    return { ok: false, reason: 'hosts-denied' }
  }
}

/** Remove our marked hosts line on unfreeze (only removes lines with our marker) */
export function unblockUpdateHost({ apply = false } = {}) {
  const hosts = hostsPath()
  if (!existsSync(hosts)) return { ok: false, reason: 'no-hosts' }
  const cur = readText(hosts)
  if (!cur.includes(HOSTS_MARK)) return { ok: true, already: true }
  if (!apply) { log.info('update: pending removal of hosts block line'); return { ok: true, planned: true } }
  try {
    const next = cur.split(/\r?\n/).filter((l) => !l.includes(HOSTS_MARK)).join('\n').trimEnd() + '\n'
    atomicWrite(hosts, next)
    log.ok('update: removed hosts block line')
    return { ok: true, changed: true }
  } catch (e) { log.warn('update: failed to remove hosts line ' + e.message); return { ok: false, reason: 'hosts-denied' } }
}

/** Optional hardening: ACL deny-write (requires admin), removed on unfreeze
 *
 * Only deny WriteData / AppendData; **never deny full (W)**: W includes Synchronize,
 * and denying it causes Node's readFileSync to fail with EPERM (while PowerShell can still read it, hiding the bug). */
function denyWrite(file, { apply = false } = {}) {
  if (!IS_WIN) return // icacls is Windows ACL semantics; skip on macOS
  const user = process.env.USERNAME || ''
  if (!apply) { log.info('update: pending ACL deny-write ' + file); return }
  try {
    execFileSync('icacls', [file, '/deny', user + ':(WD)'], { stdio: 'ignore', windowsHide: true })
    execFileSync('icacls', [file, '/deny', user + ':(AD)'], { stdio: 'ignore', windowsHide: true })
    log.ok('update: added ACL deny-write (' + user + ', write/append only)')
  } catch (e) { log.warn('update: ACL deny-write failed (likely non-admin) ' + e.message) }
}

function allowWrite(file) {
  if (!IS_WIN) return
  const user = process.env.USERNAME || ''
  try { execFileSync('icacls', [file, '/remove:d', user], { stdio: 'ignore', windowsHide: true }); log.ok('update: removed ACL deny-write') } catch { /* wasn't set */ }
}

export function unfreeze(cfg, { apply = false } = {}) {
  const p = ymlPath(cfg)
  const pr = findPristine(cfg)
  if (!pr) {
    // Even if factory snapshot is missing, clear read-only/ACL/hosts locks so no unwritable lock remains after uninstall
    if (apply && existsSync(p)) {
      setReadonly(p, false)
      allowWrite(p)
      unblockUpdateHost({ apply })
    }
    return { ok: false, reason: 'no-pristine' }
  }
  log.info('update: unfreeze -> restore factory original')
  if (!apply) return { ok: true, planned: true }
  setReadonly(p, false)
  allowWrite(p)
  unblockUpdateHost({ apply })
  copyAtomic(pr, p)
  const back = readText(p)
  if (FROZEN_RE.test(back)) { log.error('update: still frozen after restore (pristine may be wrong)'); return { ok: false, reason: 'still-frozen' } }
  log.ok('update: unfrozen')
  return { ok: true, frozen: false }
}

function copyAtomicDir(src, dst) {
  cpSync(src, dst, { recursive: true })
}

export function clearPristine(cfg) {
  try { unlinkSync(pristinePath(cfg)) } catch {}
  try { unlinkSync(globalPristinePath(cfg)) } catch {}
}
