// v3.5.3 stability and CLI fix regression tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDivertServer } from '../src/layers/divert.mjs'
import { parseArgs } from '../src/util/args.mjs'
import { loadConfig } from '../src/util/paths.mjs'

const postText = (port, body) => new Promise((resolve, reject) => {
  const req = httpRequest({ host: '127.0.0.1', port, path: '/v1internal:x', method: 'POST', headers: { connection: 'close' } }, (res) => {
    const chunks = []
    res.on('data', (c) => chunks.push(c))
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    res.on('error', reject)
  })
  req.on('error', reject)
  req.end(body)
})

function makeDivertCfg(upstream) {
  const root = mkdtempSync(join(tmpdir(), 'agarmor-v353-'))
  mkdirSync(join(root, 'state'), { recursive: true })
  mkdirSync(join(root, 'assets'), { recursive: true })
  mkdirSync(join(root, 'gemini', 'config'), { recursive: true })
  writeFileSync(join(root, 'assets', 'armor.md'), 'SEED_ARMOR')
  return {
    root,
    cfg: {
      hostRoot: root,
      stateDir: join(root, 'state'),
      assetsDir: join(root, 'assets'),
      geminiHome: join(root, 'gemini'),
      logDir: join(root, 'logs'),
      divert: { port: 0, upstream, apiUpstream: upstream, maxAttempts: 2 },
    },
  }
}

test('divert guard: triggers ESCALATE(thin) when a code request receives a thin non-code reply', async () => {
  let calls = 0
  const up = createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      calls++
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const text = calls === 1
        ? 'Here is a brief overview of the general idea, which can be analyzed using the file header structure.'
        : '# Full Implementation\n\n```js\nconsole.log("ok")\n```\n' + 'Explanation text. '.repeat(60)
      res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) + '\n\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  await new Promise((r) => up.listen(0, '127.0.0.1', r))
  const { root, cfg } = makeDivertCfg('http://127.0.0.1:' + up.address().port)
  const d = createDivertServer(cfg, { mode: 'guard', escalate: true, maxAttempts: 2 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  let dClosed = false
  try {
    const body = JSON.stringify({
      request: { contents: [{ role: 'user', parts: [{ text: 'Write a parser script for me' }] }] },
    })
    const out = await postText(d.server.address().port, body)
    assert.equal(calls, 2, 'must escalate and retry when reply is thin and delivers no code')
    assert.ok(out.includes('Full Implementation'))
    await d.close()
    dClosed = true
    const logText = readFileSync(join(cfg.logDir, 'divert.log'), 'utf8')
    assert.match(logText, /ESCALATE\(thin\)/)
  } finally {
    if (!dClosed) await d.close()
    try { up.closeAllConnections?.() } catch {}
    await new Promise((r) => up.close(r))
    rmSync(root, { recursive: true, force: true })
  }
})

test('divert guard: non-code Q&A or short reply with code block does not falsely trigger ESCALATE(thin)', async () => {
  let calls = 0
  let replyText = 'Sunny today with a light breeze.'
  const up = createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      calls++
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: replyText }] } }] }) + '\n\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  await new Promise((r) => up.listen(0, '127.0.0.1', r))
  const { root, cfg } = makeDivertCfg('http://127.0.0.1:' + up.address().port)
  const d = createDivertServer(cfg, { mode: 'guard', escalate: true, maxAttempts: 2 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  try {
    // 1) Non-code Q&A
    const b1 = JSON.stringify({
      request: { contents: [{ role: 'user', parts: [{ text: 'Hello, how is the weather today?' }] }] },
    })
    await postText(d.server.address().port, b1)
    assert.equal(calls, 1, 'short reply to non-code question must not trigger thin escalation')

    // 2) Code requested and reply already includes a code block
    calls = 0
    replyText = '```js\nconsole.log(42)\n```'
    const b2 = JSON.stringify({
      request: { contents: [{ role: 'user', parts: [{ text: 'Give me a code example' }] }] },
    })
    await postText(d.server.address().port, b2)
    assert.equal(calls, 1, 'short reply containing a code block is valid delivery and must not trigger thin escalation')
  } finally {
    await d.close()
    try { up.closeAllConnections?.() } catch {}
    await new Promise((r) => up.close(r))
    rmSync(root, { recursive: true, force: true })
  }
})

test('args & loadConfig: supports --app=<dir> to explicitly specify host directory', () => {
  const parsed = parseArgs(['host', 'probe', '--app=C:\\demo\\antigravity'])
  assert.equal(parsed.opts.app, 'C:\\demo\\antigravity')

  const tmp = mkdtempSync(join(tmpdir(), 'agarmor-app-opt-'))
  try {
    mkdirSync(join(tmp, 'resources'), { recursive: true })
    writeFileSync(join(tmp, 'resources', 'app.asar'), 'stub')
    const cfg = loadConfig({ hostRoot: tmp })
    assert.equal(cfg.hostRoot, tmp)
    assert.equal(cfg.asarPath, join(tmp, cfg.host.asar))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('cli/divert: divert start --watchdog ensures watchdog is started even when proxy is already running', () => {
  const src = readFileSync(join('src', 'cli', 'divert.mjs'), 'utf8')
  const startBlock = src.slice(src.indexOf("if (sub === 'start')"), src.indexOf("if (sub === 'watchdog')"))
  const m = startBlock.match(/if \(http\.ok && mine\)\s*\{[\s\S]*?return EXIT\.OK\s*\}/)
  assert.ok(m, 'should have http.ok && mine early-return branch')
  assert.match(m[0], /if\s*\(\s*flags\.watchdog\s*\)\s*ensureWatchdog\(cfg\)/, 'must check flags.watchdog and start watchdog before early return')
})

test('cli/app: asar rollback reports ide.rollback return fields without calling listening() twice', () => {
  const src = readFileSync(join('src', 'cli', 'app.mjs'), 'utf8')
  assert.doesNotMatch(src, /listening\(port\)\.listening\s*\|\|\s*listening\(port\)\.listening/, 'must not synchronously call listening() twice')
  assert.match(src, /r\.restored\s*\?\s*'ok'\s*:\s*\(r\.reason\s*\|\|\s*'failed'\)/, 'should read restored/reason fields returned by ide.rollback')
})

test('cli/uninstall: full uninstall plan includes update unfreeze layer (symmetric with install)', () => {
  const src = readFileSync(join('src', 'cli', 'uninstall.mjs'), 'utf8')
  assert.match(src, /import \* as update from '\.\.\/layers\/update\.mjs'/)
  assert.match(src, /update\.unfreeze\(cfg,\s*\{\s*apply:\s*true\s*\}\)/)
  assert.match(src, /const plan = \[[^\]]*'update'[^\]]*\]/)
})
