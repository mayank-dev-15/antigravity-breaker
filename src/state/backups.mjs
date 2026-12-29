// Content-addressed originals: stores only "originals", deduplicated by content.
// Iron rule: armored files must never be saved as originals, or rollback will write armor back.
//
// 2026-12-10 fix (v3.1.1 patch): originals are now stored in a **user-level global store**, not just in the current kit's state.
//
// Incident scenario: the exe on the machine is already armored, and the user downloads a new kit into a new directory and runs install --
// the new kit's shapeGate sees "already armored and verify clean" and takes noop, so **the new kit has no original**.
// Later uninstalling from the new directory fails in restoreOriginal (cannot find key) -> reports `no-original` -> exe stays armored.
// Fix: backup store is fixed at %LOCALAPPDATA%\agarmor\host-backups (shared machine-wide);
// old in-kit backups can still be read (backward compatibility), while all new writes go to the global store.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { atomicWrite, ensureDir, readJson, sha256, sha16, writeJson } from '../util/fs.mjs'
import { IS_WIN } from '../util/platform.mjs'

const normPath = (p) => {
  if (!p) return ''
  const r = resolve(String(p))
  return IS_WIN ? r.toLowerCase() : r
}

/** Global originals store: shared across kits so uninstalling from a different directory can still find the original.
 *  AGARMOR_BACKUP_DIR can override it (for tests, to avoid polluting the real store). */
export function globalBackupDir() {
  if (process.env.AGARMOR_BACKUP_DIR) return process.env.AGARMOR_BACKUP_DIR
  const base = process.env.LOCALAPPDATA || process.env.HOME || process.env.USERPROFILE || '.'
  return join(base, 'agarmor', 'host-backups')
}

/** All stores to search: global store first, then current kit (backward compatible with older installs) */
function backupDirs(cfg) {
  const dirs = [globalBackupDir()]
  if (cfg?.backupDir && cfg.backupDir !== dirs[0]) dirs.push(cfg.backupDir)
  return dirs
}

const metaIn = (dir, key) => join(dir, key + '.json')
const bakIn = (dir, key) => join(dir, key + '.bak')

/** Find an existing original path across multiple stores */
function findBak(cfg, key) {
  for (const d of backupDirs(cfg)) {
    const p = bakIn(d, key)
    if (existsSync(p)) return p
  }
  return null
}

/** Save an original; key is content hash for natural deduplication. Writes to global store. */
export function saveOriginal(cfg, file, buf, meta = {}) {
  const dir = globalBackupDir()
  ensureDir(dir)
  const key = sha16(buf)
  const bak = bakIn(dir, key)
  if (!existsSync(bak)) atomicWrite(bak, buf)
  writeJson(metaIn(dir, key), {
    key, file, size: buf.length, sha256: sha256(buf), at: new Date().toISOString(), ...meta,
  })
  return { key, path: bak }
}

/** Post-upgrade: live file was replaced by official new version (no marker) -> save new version as original first */
export function refreshStaleOriginal(cfg, file, marker) {
  if (!file || !existsSync(file)) return { refreshed: false, reason: 'missing' }
  const buf = readFileSync(file)
  if (buf.includes(Buffer.from(marker, 'utf8'))) return { refreshed: false, reason: 'armored' }
  const key = sha16(buf)
  if (findBak(cfg, key)) return { refreshed: false, reason: 'known-original' }
  saveOriginal(cfg, file, buf, { why: 'refresh-stale' })
  return { refreshed: true, key }
}

/** Find corresponding original by current live content (content match), returns path */
export function findOriginalFor(cfg, file) {
  if (!file || !existsSync(file)) return null
  return findBak(cfg, sha16(readFileSync(file)))
}

export function getOriginal(cfg, key) {
  const p = findBak(cfg, key)
  if (!p) return null
  for (const d of backupDirs(cfg)) {
    const mp = metaIn(d, key)
    if (existsSync(mp)) return { path: p, meta: readJson(mp, null), buf: readFileSync(p) }
  }
  return { path: p, meta: null, buf: readFileSync(p) }
}

/** List all originals (global store + legacy in-kit), sorted newest first */
export function listOriginals(cfg) {
  const out = []
  const seen = new Set()
  for (const dir of backupDirs(cfg)) {
    if (!existsSync(dir)) continue
    for (const f of readdirSyncSafe(dir)) {
      if (!f.endsWith('.json')) continue
      const meta = readJson(join(dir, f), null)
      if (!meta || !meta.key) continue
      if (seen.has(meta.key)) continue
      seen.add(meta.key)
      out.push(meta)
    }
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

export function dropOriginal(cfg, key) {
  for (const d of backupDirs(cfg)) {
    rmSync(bakIn(d, key), { force: true })
    rmSync(metaIn(d, key), { force: true })
  }
}

/** Find the original key for this file (used for verify-failure rollback; matches normalized meta.file, ignoring drive/case on Windows, newest first) */
export function originalKeyFor(cfg, file) {
  const want = normPath(file)
  const list = listOriginals(cfg).filter((m) => m.file === file || normPath(m.file) === want)
  return list.length ? list[0].key : null
}

/** Restore in-place: find the original for this file and write it back (refresh stale original first so post-upgrade restores the new original) */
export function restoreOriginal(cfg, file, marker = null) {
  if (marker) refreshStaleOriginal(cfg, file, marker)
  const key = originalKeyFor(cfg, file)
  if (!key) return null
  const orig = getOriginal(cfg, key)
  if (!orig) return null
  atomicWrite(file, orig.buf)
  return { restored: file, key }
}

/** Whether an original exists for this file (used by status/install for red flags) */
export function hasOriginalFor(cfg, file) {
  return Boolean(originalKeyFor(cfg, file))
}

import { readdirSync } from 'node:fs'
function readdirSyncSafe(p) { try { return readdirSync(p) } catch { return [] } }
