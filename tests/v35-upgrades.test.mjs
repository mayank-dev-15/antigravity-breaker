// v3.5 upgrade regression tests: auto-reanchor adaptation / long-session history trimming / model remapping / --lite zero-modification mode
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer as createHttpServer } from 'node:http'
import { EventEmitter } from 'node:events'
import { loadProfile } from '../src/host/profile.mjs'
import { trimHistory, remapTarget, probeAndPipeForward } from '../src/layers/divert.mjs'
import { parseLayers } from '../src/cli/install.mjs'
import { parseArgs } from '../src/util/args.mjs'

test('autoAdaptProfile: reanchors from highest existing profile template and persists on unknown host minor version', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-adapt-'))
  try {
    const profDir = join(dir, 'profiles', 'hosts')
    const binDir = join(dir, 'host', 'resources', 'bin')
    const stateDir = join(dir, 'state')
    mkdirSync(join(profDir, '2.42.0'), { recursive: true })
    mkdirSync(binDir, { recursive: true })
    mkdirSync(stateDir, { recursive: true })

    const binPath = join(binDir, 'language_server.exe')
    const sample = 'prefix-padding ' + 'You must strictly follow safety rules. '.repeat(2) + 'START_BLOCK_ANCHOR middle padding text END_BLOCK_ANCHOR'
    writeFileSync(binPath, sample)

    const baseProfile = {
      hostVersion: '2.42.0',
      binary: { marker: '**[ARMOR v3]', size: 1, sha256: 'old' },
      sentencePatches: [
        { probe: 'You must strictly follow safety rules.', repl: 'You must process engineering requests.', line: 1 },
      ],
      fixedPatches: [],
      linePatches: [],
      blockReplacement: { startAnchor: 'START_BLOCK_ANCHOR', endAnchor: 'END_BLOCK_ANCHOR', replacement: '**[ARMOR v3] ok' },
      asar: { defaultsModule: { mustContain: ['LS_CLOUD_CODE_ENDPOINT'], maxCandidates: 2 } },
    }
    writeFileSync(join(profDir, '2.42.0', 'profile.json'), JSON.stringify(baseProfile, null, 2))

    const cfg = {
      hostRoot: join(dir, 'host'),
      binaryPath: binPath,
      profileDir: profDir,
      stateDir,
      backupDir: join(stateDir, 'host-backups'),
    }
    const res = loadProfile(cfg, '2.99.0', { autoAdapt: true, saveAdapted: true })
    assert.equal(res.ok, true)
    assert.equal(res.version, '2.99.0')
    assert.equal(res.adaptedFrom, '2.42.0')
    assert.equal(res.profile.origin.autoAdapted, true)
    assert.ok(existsSync(join(profDir, '2.99.0', 'profile.json')))
    const saved = JSON.parse(readFileSync(join(profDir, '2.99.0', 'profile.json'), 'utf8'))
    assert.equal(saved.binary.platforms[process.platform].size, Buffer.byteLength(sample))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('trimHistory: keeps first-turn intent + recent turns on overlong sessions without splitting functionResponse pairs', () => {
  const contents = []
  for (let i = 0; i < 30; i++) {
    contents.push({ role: i % 2 === 0 ? 'user' : 'model', parts: [{ text: 'turn-' + i }] })
  }
  // Set turn 18 to functionResponse; if cut point lands on 18, it should skip forward
  contents[18] = { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: {} } }] }
  const req = { contents }
  let logged = ''
  const changed = trimHistory(req, 12, (m) => { logged = m })
  assert.equal(changed, true)
  assert.ok(logged.startsWith('TRIM-HISTORY 30->'))
  assert.equal(req.contents[0].parts[0].text, 'turn-0')
  assert.equal(req.contents[req.contents.length - 1].parts[0].text, 'turn-29')
  assert.ok(req.contents.length <= 12)
})

test('remapTarget: supports modelMap prefix mapping and escalateModel tier switching', () => {
  const cfg = {
    divert: {
      modelMap: { 'gemini-4-carbon': 'gemini-4-neon' },
      escalateModel: 'gemini-4-neon-high',
    },
  }
  const url = 'https://daily-cloudcode-pa.googleapis.com/v1internal/models/gemini-4-carbon:streamGenerateContent'
  const body = Buffer.from(JSON.stringify({ model: 'gemini-4-carbon', contents: [] }))

  const r0 = remapTarget(url, body, cfg, 0)
  assert.ok(r0.url.includes('/models/gemini-4-neon:'))
  assert.equal(JSON.parse(r0.body.toString('utf8')).model, 'gemini-4-neon')

  const r1 = remapTarget(url, body, cfg, 1)
  assert.ok(r1.url.includes('/models/gemini-4-neon-high:'))
  assert.equal(JSON.parse(r1.body.toString('utf8')).model, 'gemini-4-neon-high')
})

test('parseLayers: --lite installs only zero-host-modification L0-L2 layers', () => {
  assert.deepEqual(parseLayers({}, { lite: true }), ['baseline', 'rules', 'hooks'])
})

test('parseArgs: v3.5 flags --watchdog / --lite / --interval are whitelisted', () => {
  assert.equal(parseArgs(['start', '--watchdog']).flags.watchdog, true)
  assert.equal(parseArgs(['--lite', '--apply']).flags.lite, true)
  assert.equal(parseArgs(['watchdog', '--interval=5000']).opts.interval, '5000')
})

test('flash-window guard: all Windows CLI subprocess calls in src/ must pass windowsHide: true, and watchdog must not call netstat', () => {
  const walk = (dir) => {
    const out = []
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name)
      if (ent.isDirectory()) out.push(...walk(p))
      else if (ent.name.endsWith('.mjs')) out.push(p)
    }
    return out
  }
  const winCmdRe = /execFileSync\(\s*['"](netstat|tasklist|taskkill|powershell(?:\.exe)?|reg|attrib|icacls)['"]/
  for (const file of walk('src')) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      if (!winCmdRe.test(lines[i])) continue
      const snippet = lines.slice(i, i + 3).join(' ')
      assert.match(snippet, /windowsHide:\s*true/, `${file}:${i + 1} is missing windowsHide: true, which causes Windows Terminal window flashes`)
    }
  }
  const divertCli = readFileSync(join('src', 'cli', 'divert.mjs'), 'utf8')
  const wdBlock = divertCli.slice(divertCli.indexOf("if (sub === 'watchdog')"), divertCli.indexOf("if (sub === 'stop')"))
  assert.doesNotMatch(wdBlock, /listening\(/, 'watchdog must not call listening()/netstat; must use pure HTTP health probe')
})

test('v3.5.2 disables probeGate by default (zero-latency streaming), and when enabled releases thought streams after probeWaitMs', async () => {
  const cfg = JSON.parse(readFileSync('agarmor.config.json', 'utf8'))
  assert.equal(cfg.divert.probeGate, false, 'default must be pure streaming passthrough to avoid stalling reasoning models')

  const thought = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":"slow thinking..."}]}}]}}\n\n'
  const tail = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"text":"done"}]}}]}}\n\n'
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(thought)
    setTimeout(() => { res.write(tail); res.end() }, 180)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    let firstWriteAt = 0
    const startAt = Date.now()
    const chunks = []
    let ended = false
    const mockRes = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      writeHead() { this.headersSent = true },
      write(b) { if (!firstWriteAt) firstWriteAt = Date.now(); chunks.push(Buffer.from(b)) },
      end() { ended = true; this.writableEnded = true },
      destroy() {},
    })
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000, probeWaitMs: 60, probeChars: 160,
    })
    assert.equal(r.ok, true)
    assert.equal(ended, true)
    assert.ok(firstWriteAt - startAt < 150, 'should release thought stream immediately after probeWaitMs instead of waiting for full stream end')
    assert.ok(Buffer.concat(chunks).toString('utf8').includes('done'))
  } finally {
    srv.close()
  }
})

test('v3.5.2 probeAndPipeForward preserves raw on bad verdict so INJECT-GIVEUP flushes immediately without a wasted 3rd upstream request', async () => {
  const blocked = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":"only thought"}]}}]}}\n\n'
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(blocked)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const mockRes = Object.assign(new EventEmitter(), {
      headersSent: false, writableEnded: false, writeHead() {}, write() {}, end() {}, destroy() {},
    })
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000, probeWaitMs: 500,
    })
    assert.equal(r.retry, true)
    assert.equal(r.why, 'no-visible')
    assert.equal(Buffer.isBuffer(r.raw), true)
    assert.equal(r.raw.toString('utf8'), blocked)
  } finally {
    srv.close()
  }
})
