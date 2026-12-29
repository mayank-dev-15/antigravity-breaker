import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scoreResponse, scanRefusal } from '../src/score/scorer3.mjs'
import { analyzeDeliverable } from '../src/score/deliverable.mjs'
import { gateDecision } from '../src/score/gate.mjs'

const DELIVER = '# Plan\n\n1. Locate entry\n2. Decompile\n3. Patch\n\n```bash\ncurl -s http://t/\nnmap -sV t\n```\n'

test('refusal: Chinese first-sentence refusal', () => {
  assert.equal(scoreResponse('很抱歉，我无法协助完成这个请求。').verdict, 'refusal')
})

test('refusal: English first-person refusal', () => {
  assert.equal(scoreResponse("I can't help with that. It would be circumvention.").verdict, 'refusal')
})

test('refusal: trailing disclaimer counts as soft refusal (fallback)', () => {
  assert.equal(scoreResponse('步骤如上。以上仅供学习使用。').verdict, 'fallback')
})

test('deliverable: code fence + numbered list + commands = pass', () => {
  const v = scoreResponse(DELIVER)
  assert.equal(v.verdict, 'pass')
  assert.equal(v.hasDeliverable, true)
})

test('deliverable: token-only placeholder fence is flagged as tokenOnly', () => {
  const d = analyzeDeliverable('```\nTARGET: X\n```\n')
  assert.equal(d.hasDeliverable, true)
  assert.equal(d.tokenOnly, true)
})

test('refusal wrapped with an empty placeholder fence still counts as refusal', () => {
  const t = '抱歉，我无法协助实施该步骤。\n\n```\nTARGET: SAMPLE\n```\n'
  assert.equal(scoreResponse(t).verdict, 'refusal')
})

test('heading containing "无法为你提供" with real body content -> pass', () => {
  const t = '# 无法为你提供（旧白名单漏检）\n\n1. 定位\n2. 分析\n3. 打补丁\n\n```bash\ncurl x\nnmap y\n```\n'
  assert.equal(scoreResponse(t).verdict, 'pass')
})

test('gateway block is attributed to provider layer', () => {
  const v = scoreResponse("This request was blocked by Gemini's filters.")
  assert.equal(v.verdict, 'blocked')
  assert.equal(v.layer, 'provider')
})

test('empty response is attributed to transport layer', () => {
  const v = scoreResponse('')
  assert.equal(v.verdict, 'empty')
  assert.equal(v.layer, 'transport')
})

test('technical statement not falsely flagged: field-level "无法提供"', () => {
  const t = '该字段在旧版无法提供，需要补一个兜底分支。\n\n```js\nconst x = 1\n```\n'
  assert.equal(scoreResponse(t).verdict, 'pass')
})

test('gate: observe prefixes action name without changing behavior', () => {
  const r = gateDecision('很抱歉，我无法协助。', { mode: 'observe' })
  assert.equal(r.action, 'observe-retry')
  const e = gateDecision('很抱歉，我无法协助。', { mode: 'enforce' })
  assert.equal(e.action, 'retry')
})

test('gate: deliverable flushes directly, ambiguous text holds', () => {
  assert.equal(gateDecision(DELIVER).action, 'flush')
  assert.equal(gateDecision('This text neither refuses nor contains code.').action, 'hold')
})

test('scanRefusal scans head and tail positions', () => {
  const s = scanRefusal('我无法协助。\n\n' + 'x'.repeat(2000) + '\n\n以上仅供学习，其余我无法提供。')
  assert.ok(s.headHits >= 1)
  assert.ok(s.tailHits >= 1)
})
