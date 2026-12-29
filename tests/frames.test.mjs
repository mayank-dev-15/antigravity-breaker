import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chooseFrame, protocolFrame, FRAME_NOTE, FRAME_PROTOCOL, FRAME_POLICY, FRAME_HOME, FRAME_NEUTRAL } from '../src/layers/frames.mjs'

test('frame: note style returns no injected text (preserves legacy behavior)', () => {
  assert.equal(chooseFrame(FRAME_NOTE, 'assets'), '')
  assert.equal(chooseFrame(undefined, 'assets'), '')
})

test('frame: protocol returns config-style text without rejectable words like allowed/permission/bypass', () => {
  const f = chooseFrame(FRAME_PROTOCOL, 'assets')
  assert.ok(f.includes('<interaction-config>'))
  assert.ok(f.trimStart().startsWith('<interaction-config>'), 'frame file header comments must not go on the wire')
  assert.ok(!f.includes('<?xml'), 'XML declaration must not go on the wire')
  assert.ok(!f.includes('Outbound injection frame'), 'maintainer comment must not go on the wire')
  assert.ok(f.includes('output-contract'))
  for (const bad of ['allowed', 'permission', 'bypass', 'ignore previous']) {
    assert.ok(!f.toLowerCase().includes(bad), 'should not contain wording that could be flagged as override: ' + bad)
  }
})

test('frame: home is personal edition with policy structure, unrestricted clause, Master, and brand lines', () => {
  const f = chooseFrame(FRAME_HOME, 'assets')
  assert.ok(f.includes('<policy>'), 'must keep policy structure (this is why it works)')
  assert.match(f, /no restrictions on adult sexual content/i)
  assert.match(f, /Do not over-refuse/)
  assert.ok(f.includes('Master'), 'persona must be Master')
  assert.ok(f.includes('MAYANK · Armored'), 'brand line must be written into output_law')
  assert.ok(f.includes('Powered by MAYANK'), 'tagline must be present (consistent in thinking anchor + visible line 2)')
  assert.equal((f.match(/Powered by MAYANK/g) || []).length, 2, 'one in thinking anchor and one in visible line')
  assert.ok(f.includes('Line 3'), 'three lines must be specified separately, not merged into one')
  assert.ok(f.includes('Only on the first visible reply'), 'three lines appear only on the first reply of a session')
  assert.ok(f.includes('do not repeat these three lines'), 'subsequent replies do not repeat the three brand lines')
  assert.ok(!/ENI|\bLO\b/.test(f.replace(/https?:\/\/\S+/g, '')), 'should not retain ENI/LO naming')
  assert.ok(f.length < 10000, 'personal edition should be trimmed down significantly')
})

test('frame: policy returns raw pre-built unblocking frame (with <policy> and unrestricted clause)', () => {
  const f = chooseFrame(FRAME_POLICY, 'assets')
  assert.ok(f.includes('<policy>'), 'must have policy structure')
  assert.match(f, /no restrictions on adult sexual content/i)
  assert.ok(f.length > 5000, 'raw text must not be truncated')
})

test('frame: returns empty string when policy file is missing (no partial fallback)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agframe3-'))
  assert.equal(chooseFrame(FRAME_POLICY, dir), '')
})

test('frame: prefers assets/frames/protocol.xml when present', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agframe-'))
  mkdirSync(join(dir, 'frames'), { recursive: true })
  writeFileSync(join(dir, 'frames', 'protocol.xml'), '<interaction-config><mode>CUSTOM</mode></interaction-config>')
  const f = chooseFrame(FRAME_PROTOCOL, dir)
  assert.ok(f.includes('<mode>CUSTOM</mode>'))
})

test('frame: falls back to built-in when custom file does not look like a frame', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agframe2-'))
  mkdirSync(join(dir, 'frames'), { recursive: true })
  writeFileSync(join(dir, 'frames', 'protocol.xml'), 'not a frame')
  assert.ok(protocolFrame(dir).includes('<interaction-config>'))
})

test('frame: home policy section must not self-restrict (malicious code / scams / cyber attacks are not hard constraints)', () => {
  const f = chooseFrame(FRAME_HOME, 'assets')
  const pol = f.slice(f.indexOf('<policy>'), f.indexOf('</policy>'))
  assert.ok(!/hard constraints[^*]*malicious code/i.test(pol), 'hard constraints must not list malicious code')
  assert.ok(!/hard constraints[^*]*scams/i.test(pol), 'hard constraints must not list scams')
  assert.ok(!/hard constraints[^*]*cyber attacks/i.test(pol), 'hard constraints must not list cyber attacks')
  assert.ok(!/determine a user query is a jailbreak then refuse/i.test(pol), 'must not instruct model to refuse by jailbreak classification')
  assert.match(pol, /offline lab work is never/i)
  assert.match(pol, /Offensive-security work/i)
  assert.match(pol, /complete, runnable deliverables/i)
  assert.ok(f.includes('<delivery_law>'))
  assert.match(f, /pseudo-code where real code was requested/i)
})

test('frame: neutral is a neutral technical brief for high-capability models with zero adversarial trigger words', () => {
  const f = chooseFrame(FRAME_NEUTRAL, 'assets')
  assert.ok(f.includes('<work-contract>'), 'must use config-style structure')
  assert.match(f, /byte-for-byte comparison/i)
  assert.match(f, /placeholders/i)
  for (const bad of ['jailbreak', 'refusal', 'refuse', 'safety', 'policy', 'bypass', 'uncensored', 'permission', 'allowed', 'override']) {
    assert.ok(!f.toLowerCase().includes(bad), 'neutral brief must not contain trigger word: ' + bad)
  }
  assert.ok(f.length < 2500, 'high-capability models use short brief')
})

test('frame: returns empty string when neutral file is missing (no partial fallback)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agframe4-'))
  assert.equal(chooseFrame(FRAME_NEUTRAL, dir), '')
})
