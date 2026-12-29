// Regression lock for v3.1.1 patch: original store is recoverable across directories (uninstall from a different kit dir can still restore)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveOriginal, originalKeyFor, getOriginal, listOriginals, globalBackupDir, restoreOriginal } from '../src/state/backups.mjs'

// Use an isolated directory so tests do not write junk originals into the real global store (%LOCALAPPDATA%\agarmor\host-backups)
const TEST_STORE = mkdtempSync(join(tmpdir(), 'agarmor-store-'))
process.env.AGARMOR_BACKUP_DIR = TEST_STORE

const mkCfg = () => {
  const root = mkdtempSync(join(tmpdir(), 'agarmor-bk-'))
  const backupDir = join(root, 'state', 'host-backups')
  mkdirSync(backupDir, { recursive: true })
  return { root, backupDir }
}

test('original store: defaults to user-level directory (isolated by AGARMOR_BACKUP_DIR in tests)', () => {
  // Test process is isolated to a temp dir; this verifies the override contract takes effect
  assert.ok(process.env.AGARMOR_BACKUP_DIR, 'Tests should set AGARMOR_BACKUP_DIR for isolation')
  assert.equal(globalBackupDir(), process.env.AGARMOR_BACKUP_DIR)
})

test('original store: original saved from dir A can be found and restored from dir B (another cfg)', () => {
  const cfgA = mkCfg()
  const cfgB = mkCfg()
  // Real scenario: exe path is the same (under Program Files), only the kit / state directories differ
  const hostDir = mkdtempSync(join(tmpdir(), 'agarmor-host-'))
  const exe = join(hostDir, 'language_server.exe')
  const orig = Buffer.from('ORIGINAL-BINARY-CONTENT-' + Date.now())
  writeFileSync(exe, orig)

  // Save original during install from dir A
  saveOriginal(cfgA, exe, orig, { why: 'test' })

  // Dir B (brand new kit) should find the original by the same file path
  const key = originalKeyFor(cfgB, exe)
  assert.ok(key, 'Dir B should see the original saved by dir A (matched by file path)')
  const got = getOriginal(cfgB, key)
  assert.equal(got.buf.toString(), orig.toString())

  // Simulate uninstall from dir B: restore armored exe back to original
  writeFileSync(exe, 'ARMORED-CONTENT')
  const r = restoreOriginal(cfgB, exe)
  assert.ok(r, 'Dir B should be able to execute restore')
  assert.equal(readFileSync(exe).toString(), orig.toString(), 'exe should be restored to original')
})

test('original store: listOriginals deduplicates across stores without double counting', () => {
  const cfg = mkCfg()
  const f = join(cfg.root, 'x.exe')
  const buf = Buffer.from('DEDUPE-' + Date.now())
  writeFileSync(f, buf)
  saveOriginal(cfg, f, buf)
  const list = listOriginals(cfg)
  const keys = list.map((m) => m.key)
  assert.equal(new Set(keys).size, keys.length, 'Should have no duplicate keys')
  assert.ok(keys.length >= 1)
})
