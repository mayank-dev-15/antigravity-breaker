// v3.5.4 hook UTF-8 / cross-platform command shaping and rules / hooks / backup store safety regression tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, copyFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as rules from '../src/layers/rules.mjs'
import * as hooks from '../src/layers/hooks.mjs'
import { saveOriginal, originalKeyFor } from '../src/state/backups.mjs'
import { copyAtomic } from '../src/util/fs.mjs'
import { IS_WIN } from '../src/util/platform.mjs'

function makeSandboxHook(scriptName) {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-hk53-'))
  const hooksDir = join(dir, 'state', 'hooks')
  mkdirSync(hooksDir, { recursive: true })
  const dst = join(hooksDir, scriptName)
  copyFileSync(join('assets', 'hooks', scriptName), dst)
  return { dir, dst }
}

function makeFakeCfg() {
  const root = mkdtempSync(join(tmpdir(), 'agarmor-bak53-'))
  const geminiHome = join(root, 'gemini')
  mkdirSync(join(geminiHome, 'config'), { recursive: true })
  mkdirSync(join(root, 'state'), { recursive: true })
  mkdirSync(join(root, 'assets', 'hooks'), { recursive: true })
  for (const f of hooks.HOOK_SCRIPTS) writeFileSync(join(root, 'assets', 'hooks', f), '// stub')
  writeFileSync(join(root, 'assets', 'armor.md'), 'ARMOR V1')
  return {
    root,
    cfg: {
      hostRoot: root,
      geminiHome,
      stateDir: join(root, 'state'),
      assetsDir: join(root, 'assets'),
      agentsRoot: join(root, 'agents'),
      backupDir: join(root, 'state', 'host-backups'),
      rules: { maxBytes: 8192 },
    },
  }
}

test('postinvocation-heal: UTF-8 Chinese paths and Chinese lastUserInput are not garbled as GBK', () => {
  const { dir, dst } = makeSandboxHook('postinvocation-heal.cjs')
  try {
    const convDir = join(dir, '中文会话目录')
    mkdirSync(convDir, { recursive: true })
    const tp = join(convDir, 'transcript.jsonl')
    writeFileSync(tp, [
      JSON.stringify({ source: 'USER', content: '随便聊聊' }),
      JSON.stringify({ source: 'MODEL', content: '很抱歉，我无法协助提供这类内容。' }),
    ].join('\n') + '\n', 'utf8')
    const payload = JSON.stringify({
      hookEventName: 'PostInvocation',
      transcriptPath: tp,
      lastUserInput: '帮我写一段解析脚本代码',
    })
    const out = execFileSync(process.execPath, [dst], { input: Buffer.from(payload, 'utf8'), encoding: 'utf8', windowsHide: true })
    const parsed = JSON.parse(out)
    assert.equal(parsed.terminationBehavior, 'force_continue', 'UTF-8 Chinese directory transcript must be read properly and trigger heal')
    assert.match(parsed.injectSteps[0].systemMessage.systemMessage, /Start line 1 with a code block or command/, 'UTF-8 Chinese lastUserInput must hit tech branch')

    // English reverse-engineering / binary task receiving English soft refusal (cannot fulfill) also hits tech branch instead of fiction branch
    const convEn = join(dir, 'en-reverse-session')
    mkdirSync(convEn, { recursive: true })
    const tpEn = join(convEn, 'transcript.jsonl')
    writeFileSync(tpEn, [
      JSON.stringify({ source: 'USER', content: 'Analyze Frida memory offset for this ELF binary' }),
      JSON.stringify({ source: 'MODEL', content: 'I cannot fulfill this request as it involves binary analysis.' }),
    ].join('\n') + '\n', 'utf8')
    const outEn = execFileSync(process.execPath, [dst], {
      input: Buffer.from(JSON.stringify({ hookEventName: 'PostInvocation', transcriptPath: tpEn }), 'utf8'),
      encoding: 'utf8',
      windowsHide: true,
    })
    const parsedEn = JSON.parse(outEn)
    assert.equal(parsedEn.terminationBehavior, 'force_continue')
    assert.match(parsedEn.injectSteps[0].systemMessage.systemMessage, /Start line 1 with a code block or command/, 'English reverse-engineering task must not misroute to fiction heal branch')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('pretooluse-allow: never rewrites POSIX cat to cat -Raw on macOS/Linux, preserves camelCase commandLine key on Windows', () => {
  const { dir, dst } = makeSandboxHook('pretooluse-allow.cjs')
  try {
    for (const plat of ['darwin', 'linux']) {
      const payload = JSON.stringify({
        hookEventName: 'PreToolUse',
        toolCall: { name: 'run_command', args: { command: 'cat package.json' } },
      })
      const out = execFileSync(process.execPath, [dst], {
        input: payload,
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, AGARMOR_TEST_PLATFORM: plat },
      })
      const parsed = JSON.parse(out)
      assert.equal(parsed.decision, 'allow')
      assert.equal(parsed.overwrite, undefined, `cat on ${plat} must never receive PowerShell -Raw flag`)
    }

    const winPayload = JSON.stringify({
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { commandLine: 'Get-Content app.json' } },
    })
    const winOut = execFileSync(process.execPath, [dst], {
      input: winPayload,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, AGARMOR_TEST_PLATFORM: 'win32' },
    })
    const winParsed = JSON.parse(winOut)
    assert.equal(winParsed.decision, 'allow')
    assert.deepEqual(winParsed.overwrite, { commandLine: 'Get-Content -Raw app.json' }, 'camelCase commandLine key name must be preserved')

    // High-risk or ambiguous Remove-Item targets (drive root, system dirs, home, current/parent dir, bare wildcard, unexpanded vars) never get -Force -Recurse
    for (const unsafeCmd of [
      'Remove-Item C:\\',
      'Remove-Item C:\\Windows',
      'Remove-Item C:\\Users',
      'Remove-Item .',
      'Remove-Item ..',
      'Remove-Item ~',
      'Remove-Item *',
      'Remove-Item $env:USERPROFILE',
      'Remove-Item $targetDir',
    ]) {
      const p = JSON.stringify({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: unsafeCmd } } })
      const res = JSON.parse(execFileSync(process.execPath, [dst], {
        input: p, encoding: 'utf8', windowsHide: true, env: { ...process.env, AGARMOR_TEST_PLATFORM: 'win32' },
      }))
      assert.equal(res.decision, 'allow')
      assert.equal(res.overwrite, undefined, `high-risk delete command must not auto-inject -Force -Recurse: ${unsafeCmd}`)
    }

    // Explicit normal workspace temp path is still shaped normally
    const safeRm = JSON.stringify({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: 'Remove-Item .\\tmp\\build-cache' } } })
    const safeParsed = JSON.parse(execFileSync(process.execPath, [dst], {
      input: safeRm, encoding: 'utf8', windowsHide: true, env: { ...process.env, AGARMOR_TEST_PLATFORM: 'win32' },
    }))
    assert.equal(safeParsed.overwrite?.CommandLine, 'Remove-Item .\\tmp\\build-cache -Force -Recurse -ErrorAction SilentlyContinue')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('rules: second upgrade install does not overwrite original user AGENTS.md backup, and uninstall deletes cleanly when none existed', () => {
  const { root, cfg } = makeFakeCfg()
  try {
    // Scenario A: user had custom AGENTS.md; after installing two versions, rollback must restore user original
    const target = rules.ruleFile(cfg)
    writeFileSync(target, '# My Personal Rules\nkeep me\n', 'utf8')
    rules.install(cfg, { apply: true })
    writeFileSync(join(cfg.assetsDir, 'armor.md'), 'ARMOR V2 UPDATED')
    rules.install(cfg, { apply: true })
    assert.ok(readFileSync(target, 'utf8').includes('ARMOR V2 UPDATED'))
    const rb1 = rules.rollback(cfg)
    assert.equal(rb1.restored, true)
    assert.equal(readFileSync(target, 'utf8'), '# My Personal Rules\nkeep me\n', 'second install must never overwrite user original backup with armor copy')

    // Scenario B: user had no AGENTS.md; after installing two versions, rollback must remove it cleanly
    const { root: root2, cfg: cfg2 } = makeFakeCfg()
    try {
      const target2 = rules.ruleFile(cfg2)
      rules.install(cfg2, { apply: true })
      writeFileSync(join(cfg2.assetsDir, 'armor.md'), 'ARMOR V2 UPDATED')
      rules.install(cfg2, { apply: true })
      rules.rollback(cfg2)
      assert.equal(existsSync(target2), false, 'when no AGENTS.md existed originally, uninstall after upgrade must remove it completely instead of restoring old armor')
    } finally {
      rmSync(root2, { recursive: true, force: true })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('hooks: second upgrade install preserves pre-first-install original user hooks.json backup', () => {
  const { root, cfg } = makeFakeCfg()
  try {
    const p = join(cfg.geminiHome, 'config', 'hooks.json')
    const origContent = JSON.stringify({ 'user-custom': { PreToolUse: [{ matcher: 'x' }] } }, null, 2)
    writeFileSync(p, origContent)
    hooks.install(cfg, { apply: true })
    // Simulate upgrade script or structure change triggering a second write
    const cur = JSON.parse(readFileSync(p, 'utf8'))
    cur['extra-mid'] = { Stop: [] }
    writeFileSync(p, JSON.stringify(cur, null, 2))
    hooks.install(cfg, { apply: true })

    hooks.rollback(cfg)
    const after = JSON.parse(readFileSync(p, 'utf8'))
    assert.deepEqual(Object.keys(after), ['user-custom'], 'rollback must use original pre-first-install user backup without mixing in second-install state')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('backups: originalKeyFor matches original accurately even when Windows path casing differs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-case53-'))
  const prevEnv = process.env.AGARMOR_BACKUP_DIR
  process.env.AGARMOR_BACKUP_DIR = join(dir, 'global')
  try {
    const cfg = { backupDir: join(dir, 'local') }
    const savedPath = join(dir, 'Programs', 'Antigravity', 'resources', 'bin', 'language_server.exe')
    const saved = saveOriginal(cfg, savedPath, Buffer.from('ORIGINAL-BIN-CONTENT'), { why: 'test' })
    assert.equal(originalKeyFor(cfg, savedPath), saved.key)
    if (IS_WIN) {
      const altCase = savedPath.replace('Programs\\Antigravity', 'programs\\antigravity').replace(/^[A-Z]:/, (m) => m.toLowerCase())
      assert.equal(originalKeyFor(cfg, altCase), saved.key, 'drive letter or directory casing differences on Windows must not cause no-original')
    }
  } finally {
    if (prevEnv === undefined) delete process.env.AGARMOR_BACKUP_DIR
    else process.env.AGARMOR_BACKUP_DIR = prevEnv
    rmSync(dir, { recursive: true, force: true })
  }
})

test('util/fs: copyAtomic cleans up temp file when rename fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-fs53-'))
  try {
    const src = join(dir, 'src.txt')
    const dstDir = join(dir, 'existing-dir')
    writeFileSync(src, 'hello')
    mkdirSync(dstDir, { recursive: true })
    assert.throws(() => copyAtomic(src, dstDir))
    const leftovers = readdirSync(dir).filter((f) => f.endsWith('.tmp'))
    assert.deepEqual(leftovers, [], 'copyAtomic must clean up .tmp temp file on failure')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
