import { readFileSync, writeFileSync } from 'node:fs'

const p = 'C:/Users/Administrator/Desktop/antigravity-breaker/antigravity-breaker/src/layers/divert.mjs'
let s = readFileSync(p, 'utf8')

// 1) Resolve and print egress path on startup
s = s.replace(
  "  const server = createServer(async (req, res) => {",
  "  const egress = resolveEgress(cfg)\n  say('EGRESS ' + describeEgress(egress))\n  if (egress.kind === 'direct') say('EGRESS-WARN 直连：系统代理关着且没配 divert.proxy 时，账号类请求可能超时')\n\n  const server = createServer(async (req, res) => {",
)

// 2) Pass egress to all outbound calls
s = s.split('{ say })').join('{ say, egress })')
s = s.split('shaped, res)').join('shaped, res, { egress })')
s = s.split('shaped, attemptTimeoutMs)').join('shaped, attemptTimeoutMs, egress)')

writeFileSync(p, s)
console.log('patched:', s.includes('EGRESS ') && s.includes('{ say, egress }'))
