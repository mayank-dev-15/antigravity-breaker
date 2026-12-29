import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openAsar } from '../src/host/asar/read.mjs'
import { injectBadge, MARK, BADGE_JS, badgeJs, logoSrc, TARGET_ENTRY } from '../src/layers/badge.mjs'
import { badgeBlock, HUB_RE } from '../src/layers/badge.mjs'
import { buildAsar } from './_helpers.mjs'

const asarWith = (main) => {
  const p = join(tmpdir(), 'badge-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.asar')
  writeFileSync(p, buildAsar({ packed: { [TARGET_ENTRY]: Buffer.from(main) } }))
  return openAsar(p)
}

test('badge: carries marker after injection and injects only once', () => {
  const r1 = injectBadge(asarWith('console.log("main")\n'))
  assert.equal(r1.changed, true)
  const text = r1.override.toString('utf8')
  assert.ok(text.includes(MARK))
  assert.ok(text.includes('web-contents-created'))
  assert.ok(text.includes('MAYANK'))
  assert.equal(injectBadge(asarWith(text)).changed, false)
})

test('badge: fails explicitly when main.js is missing', () => {
  const p = join(tmpdir(), 'badge2-' + Date.now() + '.asar')
  writeFileSync(p, buildAsar({ packed: { '/x.js': Buffer.from('1') } }))
  const r = injectBadge(openAsar(p))
  assert.equal(r.ok, false)
  assert.equal(r.why, 'main-missing')
})

test('badge style: red background + white text, lower-right corner', () => {
  const js = badgeJs('')
  assert.match(js, /background:#dc2626/)
  assert.match(js, /color:#ffffff/)
  assert.match(js, /right:\s*'16px'/)
  assert.match(js, /bottom:\s*'16px'/)
  assert.match(js, /ag-dot/)
  assert.doesNotMatch(js, /#39FF14/)
})

test('badge click: opens MAYANK GitHub repo', () => {
  const js = badgeJs('')
  assert.match(js, /window\.open\("https:\/\/github\.com\/mayank-dev-15\/antigravity-breaker"/)
})

test('background watermark off by default: keeps only badge, no transparent bg or watermark image', () => {
  const js = badgeJs('data:image/webp;base64,AAAA')
  assert.match(js, /const WM = false/)
  assert.doesNotMatch(js, /background:transparent!important/)
  assert.doesNotMatch(js, /data:image\/webp;base64,AAAA/)
  assert.match(BADGE_JS, /const WM = false/)
})

test('background watermark (when explicitly enabled): uses logo image, centered in window, pointer-events none, rendered at natural aspect', () => {
  const js = badgeJs('data:image/webp;base64,AAAA', { watermark: true })
  assert.match(js, /const WM = true/)
  assert.match(js, /agarmor-watermark/)
  assert.match(js, /img\.src = LOGO/)
  assert.match(js, /pointer-events:none/)
  assert.match(js, /max-width:100%/)
  assert.doesNotMatch(js, /width:100%;height:auto;max-height:100%/, 'Must not stretch, which blurs')
})

test('watermark image: base64 asset exists and is readable', () => {
  const src = logoSrc()
  assert.ok(src.startsWith('data:image/webp;base64,'), 'Should be able to read logo base64')
  assert.ok(src.length > 10000, 'Logo is too small, may not be bundled')
})

test('compat export: BADGE_JS is still a string', () => {
  assert.equal(typeof BADGE_JS, 'string')
  assert.ok(BADGE_JS.includes('agarmor-badge'))
})

// Since 2.41.1 the renderer page switched to http://127.0.0.1:<port> (2.39 and earlier used https).
// Matching only https causes the injected hook to skip every page as external, making the badge vanish from the UI.
test('host page check: allows both http and https loopback pages, rejects external sites', () => {
  const re = new RegExp(HUB_RE)
  assert.ok(re.test('http://127.0.0.1:52053/#t=abc'), '2.41.1 http page must be allowed')
  assert.ok(re.test('https://127.0.0.1:59291/c/067b7abe'), '2.39 https page must still be allowed')
  assert.ok(!re.test('https://example.com/'), 'External sites must not be injected')
})

test('injected hook code uses http/https dual-allow regex', () => {
  const block = badgeBlock({ watermark: false })
  assert.match(block, /\/\^https\?:\\\/\\\/127\\\.0\\\.0\\\.1\//)
})
