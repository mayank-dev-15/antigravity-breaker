// Platform abstraction (macOS port): upstream only supported Windows; platform differences are consolidated here.
// Windows behavior remains unchanged; darwin branch only activates when process.platform==='darwin'.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export const IS_MAC = process.platform === 'darwin'
export const IS_WIN = process.platform === 'win32'
export const IS_LINUX = process.platform === 'linux'
export const IS_POSIX = !IS_WIN
export const HOME = homedir()

/** 'Antigravity.exe' -> 'Antigravity' (macOS process names have no .exe suffix) */
export const shortName = (name) => String(name || '').replace(/\.exe$/i, '')

/** Derive .app bundle path from Contents dir (returns as-is if not mac or not a bundle) */
export function appBundleOf(hostRoot) {
  if (!hostRoot) return hostRoot
  return basename(hostRoot) === 'Contents' ? dirname(hostRoot) : hostRoot
}

/** Ad-hoc sign a single Mach-O file (unsigned/invalidly signed executables are killed by the kernel on arm64). */
export function adhocSignFile(file) {
  if (!IS_MAC || !file) return { ok: false, skipped: true }
  try {
    execFileSync('codesign', ['--force', '--sign', '-', file], { stdio: 'ignore', timeout: 120000 })
    return { ok: true }
  } catch (e) {
    return { ok: false, err: e.message }
  }
}

/**
 * After modifying app.asar / language_server / app-update.yml, the bundle's code signature is invalidated
 * and the app will not launch without re-signing -- this step does not exist on Windows, but is a hard prerequisite on macOS.
 * Only applies to real .app bundles; temp dirs in unit tests (hostRoot is not Contents/Pods) are skipped.
 *
 * Order matters: language_server is a standalone Mach-O under Resources/bin; `codesign --deep` only seals it as a
 * resource into CodeResources without replacing its own signature -- Google's old signature remains on modified bytes,
 * so AMFI sends SIGKILL when Electron spawns it (Startup failed: Language server exited ... signal=SIGKILL).
 * Therefore, we must ad-hoc sign language_server individually first, then `--deep` sign the bundle to seal the new signature.
 */
export function signAppBundle(cfg) {
  if (!IS_MAC || !cfg?.hostRoot) return { ok: false, skipped: true }
  const bundle = appBundleOf(cfg.hostRoot)
  if (!bundle.endsWith('.app')) return { ok: false, skipped: true }
  if (!existsSync(join(bundle, 'Contents', 'MacOS'))) return { ok: false, skipped: true }
  if (cfg.binaryPath && existsSync(cfg.binaryPath)) {
    const ls = adhocSignFile(cfg.binaryPath)
    if (!ls.ok) return { ok: false, bundle, err: 'Failed to sign language_server individually: ' + ls.err }
  }
  try {
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'ignore', timeout: 300000 })
    return { ok: true, bundle }
  } catch (e) {
    return { ok: false, bundle, err: e.message }
  }
}
