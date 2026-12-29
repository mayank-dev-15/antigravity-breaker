// Reanchor · candidate: new anchor = skeleton's enclosing line (up to maxLine), repl generated from family template within available span
import { lineBounds } from '../../util/bytes.mjs'
import { locate } from './locate.mjs'
import { familyOf, buildRepl } from './intent.mjs'

export function candidateFor(buf, entry, { maxLine = 1400, covered = [] } = {}) {
  const loc = locate(buf, entry.probe)
  const lineAt = (pos) => {
    const [a, b] = lineBounds(buf, pos)
    return buf.subarray(a, b).toString('utf8')
  }
  const coveredHere = (text) => covered.some((p) => p && p !== entry.probe && text.includes(p.slice(0, 40)))

  let at
  if (loc.ok) at = loc.at
  else if (loc.why === 'ambiguous' && loc.positions?.length) {
    // Disambiguation: when multiple hits exist, keep only those whose line is not yet claimed by another anchor; must leave exactly one
    const free = loc.positions.filter((p) => !coveredHere(lineAt(p)))
    const uniq = [...new Set(free.map((p) => lineAt(p)))]
    if (uniq.length > 1) return { ok: false, why: 'ambiguous:' + uniq.length }
    if (uniq.length === 1) at = free.find((p) => lineAt(p) === uniq[0])
    else {
      // All hit lines are already claimed: if they are actually the same line, emit it as-is (`accept` will deduplicate)
      const all = [...new Set(loc.positions.map((p) => lineAt(p)))]
      if (all.length !== 1) return { ok: false, why: 'ambiguous:' + all.length }
      at = loc.positions[0]
    }
  } else return { ok: false, why: loc.why }

  const [a, b] = lineBounds(buf, at)
  const lineText = buf.subarray(a, b).toString('utf8')
  if (!lineText.trim()) return { ok: false, why: 'empty-line' }

  // New anchor: full line containing the hit (line-level semantics), truncated to maxLine if too long
  const probe = lineText.length <= maxLine ? lineText : lineText.slice(0, maxLine)
  const room = Buffer.byteLength(probe, 'utf8')
  const family = familyOf(entry.repl)
  const repl = family ? buildRepl(family, room) : null
  if (!repl) return { ok: false, why: family ? 'no-room' : 'family-unknown', probe }

  return { ok: true, probe, repl, family, at, lineSpan: b - a, oldProbe: entry.probe, oldRepl: entry.repl }
}
