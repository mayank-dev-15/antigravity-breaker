// Port drift regression: when divert has already been persisted to disk, but divert shifted to a fallback port, asar still points to the old port.
// The old implementation only checked for "127.0.0.1:", misclassifying this mismatch as aligned -> account fails to connect after restart.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { status, install } from '../src/layers/ide.mjs'
import { buildAsar } from './_helpers.mjs'

function hostWithAsar(asarBuf) {
  const tmp = mkdtempSync(join(tmpdir(), 'agarmor-port-'))
  const host = join(tmp, 'host')
  mkdirSync(join(host, 'resources'), { recursive: true })
  const asarPath = join(host, 'resources', 'app.asar')
  writeFileSync(asarPath, asarBuf)
  return { hostRoot: host, asarPath, asarOrigPath: asarPath + '.armor-orig', divert: { port: 50100 } }
}

const asarPointingAt = (port) => buildAsar({
  packed: {
    '/package.json': Buffer.from(JSON.stringify({ name: 'fixture', version: '2.41.1' })),
    '/dist/lsDefaults.js': Buffer.from(
      "exports.LS_API_SERVER_URL = 'http://127.0.0.1:" + port + "';\n" +
      "exports.LS_CLOUD_CODE_ENDPOINT = 'http://127.0.0.1:" + port + "';\n" +
      "function baseLsArgs() { return ['--api_server_url', exports.LS_API_SERVER_URL, '--cloud_code_endpoint', exports.LS_CLOUD_CODE_ENDPOINT] }\n",
    ),
    '/dist/main.js': Buffer.from('console.log(1)\n'),
  },
})

test('status reports port-drift and non-zero pending when asar port differs from config port', () => {
  const cfg = hostWithAsar(asarPointingAt(50101))
  const st = status(cfg, null)
  assert.ok(st.notes.includes('port-drift'), 'port drift must be flagged: ' + JSON.stringify(st.notes))
  assert.ok(st.pending > 0, 'drift must yield non-zero pending')
})

test('status reports points-at-google when asar points to official endpoints', () => {
  const cfg = hostWithAsar(buildAsar({
    packed: {
      '/package.json': Buffer.from(JSON.stringify({ name: 'fixture', version: '2.41.1' })),
      '/dist/lsDefaults.js': Buffer.from(
        "exports.LS_API_SERVER_URL = 'https://generativelanguage.googleapis.com';\n" +
        "exports.LS_CLOUD_CODE_ENDPOINT = 'https://daily-cloudcode-pa.googleapis.com';\n" +
        "function baseLsArgs() { return ['--api_server_url', exports.LS_API_SERVER_URL, '--cloud_code_endpoint', exports.LS_CLOUD_CODE_ENDPOINT] }\n",
      ),
      '/dist/main.js': Buffer.from('console.log(1)\n'),
    },
  }))
  const st = status(cfg, null)
  assert.ok(st.notes.includes('points-at-google'))
  assert.ok(!st.notes.includes('port-drift'))
})

test('no port-drift reported when ports match (aligned also depends on corner-badge key)', () => {
  const cfg = hostWithAsar(asarPointingAt(50100))
  const st = status(cfg, null)
  assert.ok(!st.notes.includes('port-drift'))
  assert.ok(!st.notes.includes('points-at-google'))
})
