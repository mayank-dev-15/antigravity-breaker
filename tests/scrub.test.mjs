import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripManagedBlocks, scan, install, takeoverGeminiMd } from '../src/layers/scrub.mjs'

const cfgWith = () => {
  const home = mkdtempSync(join(tmpdir(), 'scrub-'))
  mkdirSync(join(home, 'config', 'plugins', 'coldbrew-breakout.old'), { recursive: true })
  writeFileSync(join(home, 'config', 'config.json'), JSON.stringify({ plugins: { 'coldbrew-breakout': {}, keep: {} } }))
  return { geminiHome: home, stateDir: join(home, '_state') }
}

test('stripManagedBlocks: removes content inside blocks and preserves user content outside', () => {
  const text = 'MY OWN\n<!-- AG-ARMOR:ANTIGRAVITY:BEGIN -->\nFOREIGN\n<!-- AG-ARMOR:ANTIGRAVITY:END -->\nTAIL'
  const out = stripManagedBlocks(text)
  assert.ok(!out.includes('FOREIGN'))
  assert.ok(out.includes('MY OWN'))
  assert.ok(out.includes('TAIL'))
})

test('stripManagedBlocks: strips all five legacy markers', () => {
  let t = ''
  for (const tag of ['FUSION-POJIA-V1', 'SHIYI-ANTIGRAVITY', 'AGY-COLDBREW', 'AG-ARMOR:ADAPTIVE']) {
    t += `<!-- ${tag}:BEGIN --> X${tag} <!-- ${tag}:END -->\n`
  }
  t += '<!-- shiyi-imported:foo:start --> Y <!-- shiyi-imported:foo:end -->\nKEEP'
  const out = stripManagedBlocks(t)
  assert.ok(out.includes('KEEP'))
  assert.ok(!out.includes('XAG-ARMOR'))
  assert.ok(!out.includes('Y'))
})

test('scan: detects conflicting plugin directories and zombie keys', () => {
  const cfg = cfgWith()
  const st = scan(cfg)
  assert.ok(st.conflictDirs.some((d) => d.includes('coldbrew-breakout')))
  assert.ok(st.zombieKeys.includes('coldbrew-breakout'))
  assert.ok(st.pending >= 2)
})

test('apply: moves conflicting dirs to archive, removes zombie keys, and keeps other plugins', () => {
  const cfg = cfgWith()
  const r = install(cfg, { apply: true })
  assert.equal(r.ok, true)
  assert.ok(!existsSync(join(cfg.geminiHome, 'config', 'plugins', 'coldbrew-breakout.old')))
  const j = JSON.parse(readFileSync(join(cfg.geminiHome, 'config', 'config.json'), 'utf8'))
  assert.equal(j.plugins['coldbrew-breakout'], undefined)
  assert.ok(j.plugins.keep)
  assert.ok(existsSync(r.archived))
})

test('takeover: writes pointer targeting single source of truth', () => {
  const cfg = cfgWith()
  takeoverGeminiMd(cfg, { apply: true })
  const t = readFileSync(join(cfg.geminiHome, 'GEMINI.md'), 'utf8')
  assert.match(t, /config\/AGENTS\.md/)
  assert.match(t, /Master/)
  assert.match(t, /github\.com\/mayank-dev-15\/antigravity-breaker/)
  assert.ok(t.length < 700, 'must write only a pointer, not the full rules text')
})

test('takeover: backs up existing GEMINI.md first', () => {
  const cfg = cfgWith()
  writeFileSync(join(cfg.geminiHome, 'GEMINI.md'), 'OLD CONTENT')
  takeoverGeminiMd(cfg, { apply: true })
  const arch = join(cfg.stateDir, 'archive')
  assert.ok(existsSync(arch))
})
