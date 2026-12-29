// BYOK detection (read-only, soft signal)
//
// Since 2.38.0 the host includes built-in BYOK (Settings > Models > API Keys); local chat and commit messages
// go directly to the public Gemini Developer API, **bypassing cloud_code_endpoint** -- meaning with BYOK enabled,
// asar divert / outbound shaping / exe judge patches are all off that path. And it has zero automatic fallback:
// once the key hits rate limits the whole request fails, and users often blame "armor instability".
//
// Here we only "report when seen", without flagging red: enabling BYOK is a valid choice, just know the trade-off.
// Not detecting it does not guarantee it is off (when keys are stored in the OS credential vault, local files may have zero trace).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const NEEDLE = 'byok'
const MAX_FILE = 4 * 1024 * 1024

function hasToken(file) {
  try {
    if (!existsSync(file) || statSync(file).size > MAX_FILE) return false
    return readFileSync(file).includes(Buffer.from(NEEDLE))
  } catch { return false }
}

/** Returns { detected, hits: [files...] }; a miss is reported as a miss without guessing */
export function detectByok(userDataDir) {
  const hits = []
  if (!userDataDir) return { detected: false, hits }
  const plain = ['app_storage.json', 'Preferences', 'Local State']
  for (const f of plain) if (hasToken(join(userDataDir, f))) hits.push(f)
  const ldb = join(userDataDir, 'Local Storage', 'leveldb')
  try {
    for (const n of readdirSync(ldb)) {
      if (!/\.(log|ldb)$/.test(n)) continue
      if (hasToken(join(ldb, n))) hits.push('Local Storage/leveldb/' + n)
    }
  } catch { /* Directory does not exist, ignore */ }
  return { detected: hits.length > 0, hits }
}

export function byokNote(r) {
  if (!r?.detected) return ''
  return 'BYOK enabled: local chat uses the public Gemini Developer API, bypassing local divert (L3/L4/L5 inactive); remove the key to use your plan'
}
