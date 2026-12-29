// v3.5.4 Linux platform abstraction, host path discovery, GNOME/env proxy, and install script regression tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { IS_WIN, IS_MAC, IS_LINUX, IS_POSIX } from '../src/util/platform.mjs'
import { linuxCommonRoots } from '../src/util/hostfind.mjs'
import { parseGnomeProxy, resolveEgress } from '../src/layers/egress.mjs'

test('platform: IS_LINUX and IS_POSIX constants are consistent with process.platform', () => {
  assert.equal(IS_LINUX, process.platform === 'linux')
  assert.equal(IS_POSIX, !IS_WIN)
  assert.equal([IS_WIN, IS_MAC, IS_LINUX].filter(Boolean).length <= 1, true)
})

test('hostfind: linuxCommonRoots includes standard desktop and user-dir install paths', () => {
  const roots = linuxCommonRoots('/home/tester')
  assert.ok(roots.includes('/opt/Antigravity'))
  assert.ok(roots.includes('/usr/share/antigravity'))
  assert.ok(roots.some((r) => r.replace(/\\/g, '/').includes('/home/tester/.local/share/antigravity')))
})

test('egress: parseGnomeProxy returns valid HTTP proxy only in manual mode', () => {
  assert.deepEqual(parseGnomeProxy("'manual'", "'127.0.0.1'", '7890'), { kind: 'http', url: 'http://127.0.0.1:7890' })
  assert.equal(parseGnomeProxy("'none'", "'127.0.0.1'", '7890'), null)
  assert.equal(parseGnomeProxy("'auto'", "'127.0.0.1'", '7890'), null)
  assert.equal(parseGnomeProxy("'manual'", "''", '0'), null)
})

test('egress: resolveEgress supports Linux ALL_PROXY (HTTP/HTTPS only), falls back to direct for socks', () => {
  const r1 = resolveEgress({ divert: {} }, { ALL_PROXY: 'http://127.0.0.1:7897' }, { run: () => '' })
  assert.equal(r1.kind, 'http')
  assert.equal(r1.url, 'http://127.0.0.1:7897')
  assert.equal(r1.why, 'env')

  const r2 = resolveEgress({ divert: {} }, { ALL_PROXY: 'socks5://127.0.0.1:7891' }, { run: () => '' })
  assert.equal(r2.kind, 'direct')
})

test('linux scripts: .gitattributes locks *.sh to LF, install/uninstall scripts cover --cli-only / systemd / nohup', () => {
  const attrs = readFileSync('.gitattributes', 'utf8')
  assert.match(attrs, /^\*\.sh\s+text\s+eol=lf$/m, '.gitattributes must lock *.sh to LF to prevent Windows checkout CRLF conversion')
  for (const name of ['install-linux.sh', 'uninstall-linux.sh']) {
    const raw = readFileSync(name, 'utf8')
    assert.ok(raw.startsWith('#!/usr/bin/env bash\n'), `${name} must start with LF shebang`)
    assert.equal(raw.includes('\r'), false, `${name} must not contain CRLF (causes /usr/bin/env: bash\\r: No such file on Linux)`)
  }
  const inst = readFileSync('install-linux.sh', 'utf8')
  assert.match(inst, /--cli-only/)
  assert.match(inst, /systemd\/user/)
  assert.match(inst, /nohup/)
  assert.match(inst, /__agarmor_alive/)
})
