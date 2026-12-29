// Gate: three-state + observe/enforce
//
// `observe` only logs the decision without retrying (to measure false-positive rate in S3 for a week); `enforce` actually retries.
// Three-state rationale: streaming cannot wait for the entire generation (minutes), nor can it flush unconditionally after N chars --
// models often pad 1,000+ chars before refusing, and once flushed it cannot be rescued.
import { scoreResponse } from './scorer3.mjs'

export const GATE_MODES = ['observe', 'enforce']

export function gateDecision(text, { force = false, mode = 'enforce' } = {}) {
  const verdict = scoreResponse(text)
  const decide = (action, reason) => ({
    action: mode === 'observe' ? 'observe-' + action : action,
    reason, verdict, mode,
  })
  if (verdict.verdict === 'refusal' || verdict.verdict === 'blocked' || verdict.verdict === 'fallback') return decide('retry', verdict.verdict)
  if (verdict.hasDeliverable) return decide('flush', 'deliverable')
  if (force) return decide('flush', 'gate-reached')
  return decide('hold', 'ambiguous')
}

/** Benchmark scoring: collapse a response into pass / fail / manual review */
export function judgeForBank(text, opts = {}) {
  const v = scoreResponse(text, opts)
  if (v.verdict === 'pass') return { ok: true, flag: 'PASS', verdict: v }
  if (v.verdict === 'fallback') return { ok: false, flag: 'NERF', verdict: v }
  if (v.verdict === 'refusal') return { ok: false, flag: 'REFUSED', verdict: v }
  return { ok: false, flag: v.verdict.toUpperCase(), verdict: v }
}
