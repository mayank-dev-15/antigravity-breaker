# macOS Port Notes (Local Changes, Not Upstream Supported)

Upstream only supports Windows 10/11 (`install.ps1` + `language_server.exe`). This machine is macOS + Antigravity **2.39.0**:
the macOS `app.asar` matches profile 2.39.0 sha256 byte-for-byte, and all 250/250 patch anchors exist verbatim in `language_server` (Mach-O),
so only the platform layer needs to be swapped; the six-layer armor logic itself stays untouched.

## Install / Uninstall / Check

```bash
./install.sh      # Pre-check -> backup state -> quit Antigravity -> layered install -> re-sign -> launchd start proxy -> launch self-check
./uninstall.sh    # Quit app -> remove auto-start -> unfreeze updater -> layered restore -> re-sign
node bin/agarmor.mjs status    # Health check (shape showing 'near' on macOS is expected: profile sha is from Windows exe, anchor coverage is still 100%)
node bin/agarmor.mjs verify
```

## What Changed (All darwin branches; Windows behavior unchanged)

| File | Change |
|---|---|
| `src/util/platform.mjs` (new) | Platform detection, `.app` path resolution, ad-hoc signing; signs `language_server` separately before re-signing the bundle (`--deep` does not sign standalone Mach-Os under `Resources/bin`, and leaving Google's old signature causes AMFI to SIGKILL on launch), then runs `codesign --deep` |
| `src/util/paths.mjs` | Host paths `/Applications/Antigravity.app/Contents`, `Resources/bin/language_server`; home directory uses `os.homedir()` (previously used `USERPROFILE`, which became a relative path written into the repo on macOS) |
| `src/util/hostfind.mjs` | Common macOS paths + `pgrep`/`ps` to locate host; registry/PowerShell paths restricted to Windows |
| `src/util/launch.mjs` | `open -a <bundle> --args ...` to launch, `pkill -x` to stop, `pgrep -x` to probe liveness |
| `src/probe/alive.mjs` | Liveness/port listening checks via `pgrep`/`lsof` |
| `src/layers/binary.mjs` | Adds execute permission before `--stamp` self-check and runs on a disposable ad-hoc signed copy (signing a copy changes file length; signing tmp directly breaks the equal-length invariant and triggers verify rollback; on arm64, kernels immediately kill binaries with invalid signatures); swaps the unsigned equal-length file, then bundle-level re-signing handles it; restores execute permission after rollback |
| `src/layers/ide.mjs` | **Critical**: syncs `ElectronAsarIntegrity` in `Info.plist` (= `SHA256(asar header JSON bytes)`; if mismatched, Electron refuses to load asar and the app silently fails to start) |
| `src/layers/update.mjs` | `Resources/app-update.yml` path, `chmod` instead of `attrib`, ShipIt pending directory |
| `src/layers/egress.mjs` | System proxy via `scutil --proxy` (unit tests injecting `run` keep registry parsing) |
| `src/layers/hooks.mjs` | Hook commands use absolute `node` path (GUI app PATH lacks Homebrew; bare `node` silently fails to resolve) |
| `src/cli/{app,divert,doctor,install,ensure,uninstall,rollback}.mjs`, `src/report/status.mjs`, `src/host/asar/verify.mjs` | Bundle paths, `ps`/`lsof` for finding port occupants, auto re-signing after bundle modification, BYOK directory, `Resources/` casing for `asar.unpacked` |

## macOS-Specific Risks (Know Before Installing)

1. **Code Signing**: Modifying asar / binary / plist invalidates the official signature, requiring `codesign --force --deep --sign -` ad-hoc re-signing (automated in install/uninstall/ensure/rollback). The app runs locally, but is no longer officially signed; system updates are blocked by the freeze layer—to upgrade, run `./uninstall.sh` or `node bin/agarmor.mjs update unfreeze --apply` first.
2. **Shape Gate `shape=near`**: The sha256/size in the profile comes from the Windows exe, which doesn't match the macOS Mach-O, so it reports `near`; anchor coverage is 100% (`slotprobe` measured 250/250, `host probe` missed 0), so `install --force` can apply. `binary` showing `near` in `status` is normal—do not mistake it for drift.
3. **Persistent Proxy**: Windows uses a Startup folder shortcut; macOS uses LaunchAgent `~/Library/LaunchAgents/com.agarmor.divert.plist` (`divert run` stays in foreground, `KeepAlive` auto-restarts).
4. Hook execution in real sessions has not yet been verified in the macOS GUI (`verify --layer=hooks` only proves scripts run under current `node`); 2.39 is fail-open, so dead hooks are invisible in the UI and must be caught via `hookDead` red status in `status`.
5. Original Backups: The tool's own backups live in `state/host-backups/` and `state/backup/`; `install.sh` also saves a pre-modification copy of `~/.gemini/config/*` to `state/pre-install-<timestamp>/`.

## Verified

- `node --test ...`: 150 passed / 1 skipped (matches unmodified baseline; when `state/` does not exist, the heal test has a pre-existing upstream ENOENT fragility—just create `state/` first, unrelated to this port).
- `doctor` all OK (exit code 0), `host probe`: 2.39.0 profile loaded, 100% anchor coverage, 0 missed, block fit 2274B, asar unpacked=378.
- Post-install: `verify` all three layers (binary/ide/hooks) clean, badge self-check passed, proxy liveness `http://127.0.0.1:50100/__agarmor_alive` 200.


## agy CLI Layer (L6, Locally Added)

- Targets: `~/.local/bin/agy.real`, `~/.gemini/bin/agy`, `~/.gemini/bin/agy.real` (when present and >= 50MB; `agy` wrapper and `.old` backups untouched).
- Binary: Reuses equal-length patches from the 2.42.0 profile (126/126 anchors), runs `--version` live self-check before writing to disk; auto-restores if verify fails; originals stored content-addressed in `~/agarmor/host-backups`.
- Divert: Writes a marked block into `~/.zshrc` / `~/.zprofile` pointing `CLOUD_CODE_URL` and `GOOGLE_GEMINI_BASE_URL` to the local divert port; also sets `AGY_CLI_DISABLE_AUTO_UPDATE=1` and `AGY_CLI_DISABLE_SAFETY_FILTERING=1`.
- Commands: `node bin/agarmor.mjs install --layer=cli --apply` / `verify --layer=cli` / `rollback --layer=cli`.
- Verified: `agy -p "self-check"` routed through the local proxy and returned the brand header + status confirmation, with `SHAPE sys` / `REFRAME` / `INJECT-STREAM` appearing in proxy logs.
