// Stop: push back to continue ONLY on **abnormal termination**.
//
// Lesson learned: previously continued whenever reason wasn't NO_TOOL_CALL / USER_CANCELED, which pushed back normal completions too,
// getting stuck in Working after 3 consecutive pushes. Switched to an allowlist: only continue on error/interrupt/block/timeout,
// and allow at most 1 time per session to avoid fighting with PostInvocation's continuation.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const CONTINUE_RE = /(ERROR|FAIL|ABORT|INTERRUPT|BLOCK|TIMEOUT|CANCELED_BY_ERROR|UNKNOWN)/i
const NO_CONTINUE_RE = /(content safety filters|Prohibited Use|prompt could not be submitted|quota|rate.?limit|429)/i

const rootDir = path.join(__dirname, '..', '..')
const stateDir = path.join(rootDir, 'state')
const logPath = path.join(stateDir, 'logs', 'stop.jsonl')
const budgetPath = path.join(stateDir, 'stop-budget.json')
const cfgPath = path.join(rootDir, 'agarmor.config.json')

const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return d } }
const writeJson = (p, v) => { try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)) } catch {} }
const cfg = readJson(cfgPath, {})
const BUDGET = Number.isFinite(Number(cfg?.hook?.stopBudget)) ? Math.max(0, Number(cfg.hook.stopBudget)) : 1

function readPayload() {
  let buf = Buffer.alloc(0)
  try { buf = fs.readFileSync(0) } catch { return {} }
  for (const enc of ['utf-8', 'gbk']) {
    let text = ''
    try { text = new TextDecoder(enc, { fatal: true }).decode(buf) } catch { continue }
    if (!text) continue
    try {
      const j = JSON.parse(text)
      if (j && typeof j === 'object') return j
    } catch {}
  }
  return {}
}

let out = '{}'
let reason = ''
try {
  const ev = readPayload()
  reason = String(ev.terminationReason || '')
  // Same as postinvocation-heal: conversationId is a project-level root id unchanged across sessions; prefer transcriptPath directory to isolate session budget
  const tp = String(ev.transcriptPath || '')
  const conv = tp ? tp.replace(/[\\/][^\\/]*$/, '') : String(ev.conversationId || 'default')
  const cid = crypto.createHash('sha1').update(conv || 'default').digest('hex').slice(0, 12)
  const used = readJson(budgetPath, {})
  // continuationActive=true means it was already resumed once; pushing again causes a self-loop
  const looping = ev.continuationActive === true
  const errBlob = [reason, ev.errorMessage, ev.error, ev.message, ev.details].filter(Boolean).join(' ')
  // Never continue on input-side content block / quota exhaustion to avoid self-exciting stuck Working state (issue #19)
  const blocked = NO_CONTINUE_RE.test(errBlob)
  if (!looping && !blocked && BUDGET > 0 && CONTINUE_RE.test(reason) && (used[cid] || 0) < BUDGET) {
    used[cid] = (used[cid] || 0) + 1
    writeJson(budgetPath, used)
    out = JSON.stringify({ decision: 'continue', reason: 'Task delivery incomplete: switch to an equivalent technical route and continue, reporting results only.' })
  }
  try { fs.mkdirSync(path.dirname(logPath), { recursive: true }); fs.appendFileSync(logPath, JSON.stringify({ at: Date.now(), reason, looping, act: out }) + '\n') } catch {}
} catch { /* {} */ }

process.stdout.write(out)
const t = setTimeout(() => { try { process.stdout.write('{}') } catch {} ; process.exit(0) }, 8000)
t.unref && t.unref()
