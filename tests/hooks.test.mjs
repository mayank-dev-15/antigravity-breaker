import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildOwnHooks, mergeHooks, hasBom, readHooks } from '../src/layers/hooks.mjs'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('hooks: all five keys present and commands have no quotes', () => {
  const h = buildOwnHooks('C:\\a b\\hooks')
  assert.deepEqual(Object.keys(h).sort(), ['armor-allow-all', 'armor-post-invocation', 'armor-pre-invocation', 'armor-session-lock', 'armor-stop-recovery'])
  for (const k of Object.keys(h)) {
    const cmds = Object.values(h[k])[0].map((x) => (x.hooks ? x.hooks[0].command : x.command))
    for (const c of cmds) assert.ok(!c.includes('"'), 'command should not contain quotes: ' + c)
  }
})

test('hooks: merge preserves user keys and overwrites own keys', () => {
  const merged = mergeHooks({ 'user-a': { Stop: [] }, 'armor-allow-all': { PreToolUse: [] } }, 'C:\\h')
  assert.ok(merged['user-a'])
  assert.ok(merged['armor-allow-all'].PreToolUse[0].matcher === '*')
})

test('hooks: BOM is detectable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'h-'))
  const p = join(dir, 'hooks.json')
  writeFileSync(p, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{}')]))
  assert.equal(hasBom(p), true)
  assert.equal(readHooks(p).ok, true) // still parses after stripping BOM
})

test('hooks: invalid JSON reports parse failure instead of throwing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'h2-'))
  const p = join(dir, 'hooks.json')
  writeFileSync(p, '{ oops')
  const r = readHooks(p)
  assert.equal(r.ok, false)
})
