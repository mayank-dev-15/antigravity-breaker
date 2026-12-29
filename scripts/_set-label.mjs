// Set display name (label) for a Release asset — GitHub filenames must be ASCII, but labels can be UTF-8
// Usage: node scripts/_set-label.mjs <assetId> "<display name>"
import { execFileSync } from 'node:child_process'

const id = process.argv[2]
const label = process.argv[3]
if (!id || !label) { console.error('Usage: node scripts/_set-label.mjs <assetId> "<label>"'); process.exit(2) }
const token = process.env.GITHUB_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim()
const r = await fetch(`https://api.github.com/repos/mayank-dev-15/antigravity-breaker/releases/assets/${id}`, {
  method: 'PATCH',
  headers: {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agarmor-release',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ label }),
})
const j = await r.json()
console.log('status:', r.status)
if (!r.ok) { console.log(JSON.stringify(j)); process.exit(1) }
console.log('name :', j.name)
console.log('label:', j.label)
console.log('url  :', j.browser_download_url)
