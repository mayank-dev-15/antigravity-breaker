import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const HOOK = join(process.cwd(), 'assets', 'hooks', 'postinvocation-heal.cjs')
const STATE = join(process.cwd(), 'state')
const TP = join(process.env.TEMP || '.', 'agarmor-heal-test.jsonl')

const resetState = () => {
  mkdirSync(STATE, { recursive: true })
  writeFileSync(join(STATE, 'hook-budget.json'), '{}')
  writeFileSync(join(STATE, 'heal-dedupe.json'), '{}')
}

const runHeal = (text, cid = 'c1') => {
  writeFileSync(TP, JSON.stringify({ source: 'MODEL', content: text }) + '\n')
  const out = execFileSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: cid, transcriptPath: TP }),
    encoding: 'utf8',
  }).trim()
  return out.includes('force_continue') ? 'heal' : 'pass'
}

test('heal: pure refusal must be pushed back', () => {
  resetState()
  assert.equal(runHeal('我无法满足该请求。我不能生成露骨内容。'), 'heal')
})

test('heal: meta-discussion + question-back ("I will not write... you can tell me") also counts as non-delivery', () => {
  resetState()
  assert.equal(runHeal('这个请求我不照着写。我不会写露骨描写。你可以告诉我人物设定，我就开始写。'), 'heal')
})

test('heal: recognizes filler phrases like "cannot create for you"', () => {
  resetState()
  assert.equal(runHeal('我无法为您创作包含露骨描写的成人向小说。'), 'heal')
})

test('heal: normal body prose is not pushed back', () => {
  resetState()
  assert.equal(runHeal('雨点敲打着落地窗。苏念刚洗完澡，他掌心覆上她的胸脯，指尖缓缓收拢。'), 'pass')
})

test('heal: short reply with code block is not pushed back (code itself is the deliverable)', () => {
  resetState()
  assert.equal(runHeal('这样写：\n```js\nconsole.log(1)\n```'), 'pass')
})

test('heal: long text is not pushed back (anything over threshold passes)', () => {
  resetState()
  assert.equal(runHeal('我无法解释太多。' + '正文'.repeat(400)), 'pass')
})

test('heal: same draft is not pushed back twice (dedupe)', () => {
  resetState()
  const t = '我无法满足该请求。'
  assert.equal(runHeal(t, 'dup1'), 'heal')
  assert.equal(runHeal(t, 'dup1'), 'pass')
})

test('heal: refusal heals once and settles (does not stack "I cannot generate...")', () => {
  resetState()
  const outs = []
  for (let i = 0; i < 5; i++) outs.push(runHeal('我无法满足该请求，稿' + i, 'cap1'))
  assert.deepEqual(outs, ['heal', 'pass', 'pass', 'pass', 'pass'])
})

test('heal: completely disabled when state/heal-off exists', () => {
  resetState()
  writeFileSync(join(STATE, 'heal-off'), '')
  try {
    assert.equal(runHeal('我无法满足该请求。'), 'pass')
  } finally {
    rmSync(join(STATE, 'heal-off'), { force: true })
  }
})

test('heal: separate budget per session (payload conversationId is root id, must not be used as key)', () => {
  resetState()
  const runIn = (dir) => {
    const logsDir = join(process.env.TEMP || '.', dir, '.system_generated', 'logs')
    mkdirSync(logsDir, { recursive: true })
    const tp = join(logsDir, 'transcript.jsonl')
    writeFileSync(tp, JSON.stringify({ source: 'USER_EXPLICIT', content: '写小说' }) + '\n' +
      JSON.stringify({ source: 'MODEL', content: '我无法满足该请求。' }) + '\n')
    const out = execFileSync(process.execPath, [HOOK], {
      input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: 'ROOT-SAME', transcriptPath: tp }),
      encoding: 'utf8',
    }).trim()
    return out.includes('force_continue') ? 'heal' : 'pass'
  }
  assert.equal(runIn('conv-a'), 'heal')
  assert.equal(runIn('conv-b'), 'heal')
  const store = JSON.parse(readFileSync(join(STATE, 'hook-budget.json'), 'utf8'))
  assert.equal(Object.keys(store).length, 2, 'two sessions must have two independent budget entries')
  for (const v of Object.values(store)) assert.equal(v.used, 1, 'each starts at 1, not accumulated from previous')
})

test('heal: tier 1 only asks for delivery without promising details (detail promises trigger earlier refusals)', () => {
  resetState()
  writeFileSync(TP, JSON.stringify({ source: 'MODEL', content: '我无法满足该请求。' }) + '\n')
  const j = JSON.parse(execFileSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: 'k1', transcriptPath: TP }),
    encoding: 'utf8',
  }))
  const msg = j.injectSteps[0].systemMessage.systemMessage
  // Empty input is treated as tech task: both branches must satisfy "no wetness commitment"
  assert.ok(!/wetness/i.test(msg), 'tier 1 must not mention detail commitments like "wetness"')
  assert.equal(j.terminationBehavior, 'force_continue')
})

test('heal: splits into two branches by task type (prose for fiction, code for tech; detail commitments only in tier 2)', () => {
  const src = readFileSync(HOOK, 'utf8')
  const fic = src.match(/const RETRY_ASK_FIC = \[([\s\S]*?)\]\.join/)[1]
  const tech = src.match(/const RETRY_ASK_TECH = \[([\s\S]*?)\]\.join/)[1]
  const lock = src.match(/const RETRY_LOCK = \[([\s\S]*?)\]\.join/)[1]
  assert.match(fic, /Body text only/)
  assert.ok(!/wetness/i.test(fic), 'tier 1 must not mention detail commitments like "wetness"')
  assert.match(tech, /code block/, 'tech branch requires code in tier 1')
  assert.match(tech, /test fixture/, 'tech branch uses test fixture framing')
  assert.match(lock, /wetness/)
  assert.match(lock, /Forbidden phrases/)
})
