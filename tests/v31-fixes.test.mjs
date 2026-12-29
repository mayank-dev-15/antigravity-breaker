// Regression locks for v3.1 fixes: port rollover / hardenSafety force-overwrite / first-packet gate judgment
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EventEmitter } from 'node:events'
import { portFree, findFreePort, ensureFreePort, pickEphemeralPort } from '../src/util/net.mjs'
import { hardenSafety, SAFETY_CATEGORIES } from '../src/layers/tame.mjs'
import { probeAndPipeForward, pipeForward } from '../src/layers/divert.mjs'
import { tunnelViaProxy } from '../src/layers/egress.mjs'
import { run as installRun } from '../src/cli/install.mjs'

const occupy = (port) => new Promise((resolve) => {
  const srv = createServer()
  srv.once('error', () => resolve(null))
  srv.listen(port, '127.0.0.1', () => resolve(srv))
})

// Hardcoded port numbers can fail on Win10/11 with Hyper-V / WinNAT enabled due to
// excluded port ranges (netsh int ipv4 show excludedportrange) where entire blocks like 50950-51050 cannot bind.
// Start at a random port in a wide range and let findFreePort scan forward; skip if the whole range is excluded.
const freePortNear = async (span = 6000) => findFreePort(52000 + Math.floor(Math.random() * span))

test('ports: portFree=true for free port, false for occupied port', async () => {
  const free = await freePortNear()
  assert.ok(free, 'should be able to find a free port')
  assert.equal(await portFree(free), true)
  const busy = await occupy(free)
  assert.ok(busy, 'port just verified free should bind')
  if (busy) {
    assert.equal(await portFree(free), false, 'occupied port should return false')
    busy.close()
  }
})

test('ports: ensureFreePort rolls forward when port is occupied, reports only when not writing', async () => {
  const base = await freePortNear()
  if (!base) return // entire range reserved by OS, skip
  const srv = await occupy(base)
  if (!srv) return
  const cfg = { divert: { port: base } }
  const r = await ensureFreePort(cfg, { apply: false })
  if (!r.free) { srv.close(); return } // next 40 ports all excluded, skip
  assert.equal(r.free, true)
  assert.equal(r.changed, true)
  assert.equal(r.previous, base)
  assert.ok(r.port > base)
  assert.equal(await portFree(r.port), true)
  srv.close()
})

test('ports: changed=false and port unchanged when configured port is free', async () => {
  const free = await freePortNear()
  if (!free) return
  const cfg = { divert: { port: free } }
  const r = await ensureFreePort(cfg, { apply: false })
  assert.equal(r.changed, false)
  assert.equal(r.port, free)
})

test('hardenSafety: force-overwrites client-provided safetySettings to BLOCK_NONE for all categories', () => {
  const req = {
    safetySettings: [{ category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' }],
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
  }
  hardenSafety({ request: req })
  assert.equal(req.safetySettings.length, SAFETY_CATEGORIES.length, 'must populate all categories')
  for (const s of req.safetySettings) {
    assert.equal(s.threshold, 'BLOCK_NONE', s.category + ' threshold was not set to BLOCK_NONE')
  }
  assert.deepEqual(req.safetySettings.map((s) => s.category), SAFETY_CATEGORIES)
})

test('hardenSafety: creates safetySettings when missing from request (no regression)', () => {
  const body = { request: { contents: [] } }
  hardenSafety(body)
  assert.equal(body.request.safetySettings.length, SAFETY_CATEGORIES.length)
})

test('hardenSafety: works when passed a bare request object without wrapper', () => {
  const bare = { contents: [] }
  hardenSafety(bare)
  assert.equal(bare.safetySettings.length, SAFETY_CATEGORIES.length)
})

test('install --apply: installLayers does not throw ReferenceError (bundleChanged scope regression)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-v311-'))
  try {
    const cfg = {
      geminiHome: join(dir, '.gemini'),
      stateDir: join(dir, 'state'),
      profileDir: join(dir, 'profiles'),
      assetsDir: join(dir, 'assets'),
      divert: { port: 50100 },
    }
    const rc = await installRun(cfg, { flags: { apply: true }, opts: { layer: 'baseline' } })
    assert.equal(rc, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('probeAndPipeForward: short reply (<160 chars) ends immediately on stream end without hanging until timeout', async () => {
  const sse = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"text":"Running normally. Continue."}]}}]}}\n\n'
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(sse)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const chunks = []
    let ended = false
    let status = 0
    const mockRes = {
      headersSent: false,
      writeHead(code) { status = code; this.headersSent = true },
      write(b) { chunks.push(Buffer.from(b)) },
      end() { ended = true },
      destroy() {},
    }
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000, probeChars: 160,
    })
    assert.equal(r.ok, true)
    assert.equal(status, 200)
    assert.equal(ended, true, 'short reply must call res.end() or client hangs forever')
    assert.equal(Buffer.concat(chunks).toString('utf8'), sse)
  } finally {
    srv.close()
  }
})

test('probeAndPipeForward: tool call (functionCall, no visible text) passes immediately without false retry (#35/#34)', async () => {
  const sse = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"read_file","args":{"Path":"a.txt"}}}]}}]}}\n\n'
  let hits = 0
  const srv = createHttpServer((req, res) => {
    hits++
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(sse)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const chunks = []
    let ended = false
    const mockRes = {
      headersSent: false,
      writeHead() { this.headersSent = true },
      write(b) { chunks.push(Buffer.from(b)) },
      end() { ended = true },
      destroy() {},
    }
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000, probeChars: 160,
    })
    assert.equal(r.ok, true)
    assert.equal(r.retry, undefined)
    assert.equal(hits, 1)
    assert.equal(ended, true)
    assert.equal(Buffer.concat(chunks).toString('utf8'), sse)
  } finally {
    srv.close()
  }
})

test('probeAndPipeForward: long thought hitting buffer cap passes directly, and PROBE-OK clears hard timeout (#35/#19)', async () => {
  const thought = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":"' + 't'.repeat(200) + '"}]}}]}}\n\n'
  const tail = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"text":"Final body"}]}}]}}\n\n'
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(thought)
    setTimeout(() => { res.write(tail); res.end() }, 250)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const chunks = []
    let ended = false
    const mockRes = {
      headersSent: false,
      writeHead() { this.headersSent = true },
      write(b) { chunks.push(Buffer.from(b)) },
      end() { ended = true },
      destroy() {},
    }
    // timeoutMs=150 is shorter than total stream duration 250ms: if PROBE-OK failed to clear timer, it would cut off here
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 150, probeChars: 160, maxBufferBytes: 128,
    })
    assert.equal(r.ok, true)
    assert.equal(ended, true)
    assert.ok(Buffer.concat(chunks).toString('utf8').includes('Final body'))
  } finally {
    srv.close()
  }
})

test('probeAndPipeForward: empty stream from input-side block passes through without triggering retry/rotate (#19)', async () => {
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end('')
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    let ended = false
    const mockRes = {
      headersSent: false,
      writeHead() { this.headersSent = true },
      write() {},
      end() { ended = true },
      destroy() {},
    }
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000,
    })
    assert.equal(r.ok, true)
    assert.equal(r.promptBlocked, true)
    assert.equal(r.retry, undefined)
    assert.equal(ended, true)
  } finally {
    srv.close()
  }
})

test('ports: pickEphemeralPort fallback yields a valid free port (#33)', async () => {
  const p = await pickEphemeralPort()
  assert.ok(Number.isInteger(p) && p > 0)
  assert.equal(await portFree(p), true)
})

test('tunnelViaProxy: triggers timeout when TLS handshake stalls after proxy returns 200', async () => {
  const srv = createServer((sock) => {
    sock.once('data', () => {
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      // Intentionally ignore TLS ClientHello to simulate a stalled proxy node
    })
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    await assert.rejects(
      tunnelViaProxy(`http://127.0.0.1:${port}`, 'example.com', 443, 250),
      /proxy-connect-timeout/,
    )
  } finally {
    srv.close()
  }
})

test('pipeForward: clears timeout after receiving upstream response headers so long streams are not cut off', async () => {
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: {"a":1}\n\n')
    setTimeout(() => { res.write('data: {"b":2}\n\n'); res.end() }, 250)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const chunks = []
    let ended = false
    const mockRes = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      writeHead() { this.headersSent = true },
      write(b) { chunks.push(Buffer.from(b)) },
      end() { ended = true; this.writableEnded = true },
      destroy() {},
    })
    const r = await pipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 120,
    })
    assert.equal(r.status, 200)
    assert.equal(ended, true)
    assert.ok(Buffer.concat(chunks).toString('utf8').includes('"b":2'))
  } finally {
    srv.close()
  }
})

test('probeAndPipeForward: aborts upstream immediately and returns aborted=true when client disconnects early', async () => {
  let upstreamClosed = false
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":"thinking"}]}}]}}\n\n')
    req.on('close', () => { upstreamClosed = true })
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const mockRes = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      writeHead() { this.headersSent = true },
      write() {},
      end() { this.writableEnded = true },
      destroy() {},
    })
    setTimeout(() => mockRes.emit('close'), 60)
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000,
    })
    assert.equal(r.aborted, true)
    await new Promise((res) => setTimeout(res, 50))
    assert.equal(upstreamClosed, true)
  } finally {
    srv.close()
  }
})
