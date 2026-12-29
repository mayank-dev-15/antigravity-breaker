// File utilities: expand ~, hashing, atomic write, JSON, directories
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export const expand = (p) => String(p || '').replace(/^~(?=$|[\\/])/, homedir())
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
export const sha256File = (p) => sha256(readFileSync(p))
export const sha16 = (buf) => sha256(buf).slice(0, 16)

export function ensureDir(p) { mkdirSync(p, { recursive: true }); return p }

let tmpSeq = 0
const tmpPathFor = (p) => join(dirname(p), `.${process.pid}.${Date.now()}.${++tmpSeq}.tmp`)

/** Atomic write: temp file + rename (same directory to avoid cross-volume issues) */
export function atomicWrite(p, data) {
  ensureDir(dirname(p))
  const tmp = tmpPathFor(p)
  writeFileSync(tmp, data)
  try { renameSync(tmp, p) } catch (e) { try { rmSync(tmp, { force: true }) } catch {} ; throw e }
  return p
}

export function readText(p) { return readFileSync(p, 'utf8') }
/** PowerShell 5.1 Set-Content on Windows adds a BOM; always strip BOM for JSON/text */
export const stripBom = (t) => String(t).replace(/^\uFEFF/, '')
export function readJson(p, fallback = null) {
  try { return JSON.parse(stripBom(readFileSync(p, 'utf8'))) } catch { return fallback }
}
export function writeJson(p, obj) { return atomicWrite(p, JSON.stringify(obj, null, 2) + '\n') }

export function copyAtomic(src, dst) {
  ensureDir(dirname(dst))
  const tmp = tmpPathFor(dst)
  copyFileSync(src, tmp)
  try { renameSync(tmp, dst) } catch (e) { try { rmSync(tmp, { force: true }) } catch {} ; throw e }
  return dst
}

export const exists = (p) => existsSync(p)
export const abs = (root, rel) => resolve(root, rel)

/** Quote path when it contains spaces (hook commands must not be quoted, so for display only) */
export const q = (p) => (/\s/.test(p) ? `"${p}"` : p)
