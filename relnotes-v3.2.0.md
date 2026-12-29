# Infinite-N Antigravity Armor-Break v3.2.0

**Supports Antigravity 2.41.1 (Windows)** · Fixes both issues from the previous release: missing badge after install and refusal to install when no profile matched.

> Attachment display name: **Infinite-N Antigravity Armor-Break** (GitHub attachment filenames only support ASCII; display name uses label)

## Why This Release Was Necessary

2.41.1 changed the renderer process page from `https://127.0.0.1:<port>` to `http://127.0.0.1:<port>`.
The badge injection hook checked host pages against `^https://127\.0\.0\.1`, so **every page was skipped as an external site**:

- Without a 2.41.1 profile -> `status` reported `no-profile`, and `install` refused to proceed.
- Even if forced, the badge code sat inside asar unable to inject into the DOM, leaving no indicator in the UI.

The adjudicator prompt itself was not rewritten—all 126 anchors survived verbatim, and the patch set is byte-for-byte identical to 2.39.0.

## Fixes in This Release

| # | Issue | Fix |
|---|---|---|
| 1 | Added host version 2.41.1 | `profiles/hosts/2.41.1/profile.json`: 126/126 anchors, equal-length block patch 2274B, `--stamp` live self-check passed; `_carried` archived in sync for the next release |
| 2 | Badge injection only matched `https://`, skipping all `http://` pages in 2.41.1 | Changed host page check to `^https?://127\.0\.0\.1` (both injection side and `badge check` side) and locked regression tests; bumped `MARK` to v17 so old asars idempotently re-inject |
| 3 | Entrance animation froze at `opacity:0` when window was `hidden`, causing false negatives in `badge check` | Self-check now calls `getAnimations().finish()` before measuring; treats `hidden` pages as visible |
| 4 | `scripts/stop-host.ps1` hit a PID that already exited with its parent tree; `$ErrorActionPreference='Stop'` treated `taskkill` stderr as a terminating error, aborting the entire install | Temporarily lowered EAP and suppressed output, leaving unkillable processes to the polling fallback; restored UTF-8 BOM |
| 5 | `ide` layer only checked `127.0.0.1:` without checking the port; after divert shifted ports, asar still pointed to the old port yet reported `aligned`, breaking login on restart | `status` now compares against the actual port and reports `port-drift` on mismatch; added `tests/ide-port-drift.test.mjs` |
| 6 | Port tests hardcoded 50950/50980/50990/51010, which fall in system-reserved ranges on machines with Hyper-V/WinNAT enabled, causing guaranteed failures | Changed to wide-range random starting port + skip when unavailable |
| 7 | When re-running install, our own proxy still occupied the port; port pre-check treated it as a conflict, shifting the port by 1 every install and desyncing asar from the proxy | Pre-check now recognizes "this directory's proxy is already running" and reuses the port |
| 8 | Port drift left orphan proxies on old ports while the pid file only tracked the latest one, so `divert stop` couldn't clean them all | Claims all `divert run` processes from this directory by command line and stops them together; `wmic` was removed in newer Win11, switched to PowerShell CIM with forced UTF-8 output |

## Quality Verification

- Full unit test suite: **169 / 169 passed** (added 2 badge URL check tests and 3 port-drift tests).
- Real-machine install pass: `verify` all three layers clean, `badge check` PASS, new session replies include the three-line brand anchor.

## Installation

- **Windows**: Download attachment -> extract -> completely close Antigravity (including tray) -> double-click `install.cmd`
- Upgrading from an older version: just re-run `install.cmd`—already aligned layers are skipped automatically, and exe/asar will be re-adapted.

**Permanently Open Source · Non-Commercial License** (free to use and modify; not for sale)
