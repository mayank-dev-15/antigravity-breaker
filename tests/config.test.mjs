import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mergeDeep, DEFAULTS } from '../src/util/paths.mjs'

test('mergeDeep: deep-merges nested objects, replaces arrays wholesale', () => {
  const base = { a: 1, n: { x: 1, y: 2 }, arr: [1, 2] }
  const over = { n: { y: 9, z: 3 }, arr: [7] }
  const out = mergeDeep(base, over)
  assert.equal(out.a, 1)
  assert.deepEqual(out.n, { x: 1, y: 9, z: 3 }, 'Default keys must not be eaten by user config')
  assert.deepEqual(out.arr, [7], 'Arrays are replaced wholesale')
})

test('mergeDeep: returns base as-is when over is not an object', () => {
  assert.deepEqual(mergeDeep({ a: 1 }, null), { a: 1 })
  assert.deepEqual(mergeDeep({ a: 1 }, [1]), { a: 1 })
})

test('config: setting only divert.port must still preserve upstream / apiUpstream', () => {
  // Minimal repro for the "dropped login" bug: shallow merge replaces the entire divert object,
  // leaving upstream=undefined so the proxy joins undefined/path -> Invalid URL -> 502.
  const out = mergeDeep(DEFAULTS, { divert: { port: 50999 } })
  assert.equal(out.divert.port, 50999)
  assert.equal(out.divert.upstream, DEFAULTS.divert.upstream)
  assert.equal(out.divert.apiUpstream, DEFAULTS.divert.apiUpstream)
  assert.ok(/^https:\/\//.test(out.divert.upstream))
})

test('config: endpoints in repo agarmor.config.json must be valid URLs', () => {
  const raw = JSON.parse(readFileSync('agarmor.config.json', 'utf8'))
  const out = mergeDeep(DEFAULTS, raw)
  for (const key of ['upstream', 'apiUpstream']) {
    assert.ok(/^https?:\/\/[^/]+/.test(String(out.divert[key])), key + ' must be a valid URL, got: ' + out.divert[key])
    assert.ok(!/undefined/.test(String(out.divert[key])), key + ' must not contain undefined')
  }
})
