# Linux Support Notes (agy CLI + Linux Desktop)

Corresponds to Issue #18 (`agy` CLI and desktop support on Linux). This port does not modify any existing Windows / macOS behavior; it only adds `process.platform === 'linux'` branches and one-click Linux install/uninstall scripts.

## Quick Install / Uninstall

### A. Headless Linux Server / `agy` CLI Only (Recommended)

```bash
chmod +x install-linux.sh uninstall-linux.sh
./install-linux.sh --cli-only
source ~/.bashrc   # or source ~/.zshrc
agy -p "self-check"
```

Installation flow:
1. Installs L0 baseline, L1 rules, L2 hooks, and L6 `agy` CLI (automatically discovers ELF binaries such as `~/.local/bin/agy.real` and `~/.gemini/bin/agy`, applies equal-length adjudicator patches, runs a live `--version` self-check before writing to disk, and writes `CLOUD_CODE_URL` / `GOOGLE_GEMINI_BASE_URL` / `AGY_CLI_DISABLE_AUTO_UPDATE=1` to your shell rc).
2. Automatically prefers registering a `systemd --user` persistent service (`~/.config/systemd/user/agarmor-divert.service`); in Docker containers or WSL environments without systemd, automatically falls back to a background `nohup` process (PID recorded in `state/linux-divert.pid`).
3. Probes `http://127.0.0.1:<port>/__agarmor_alive` to confirm the proxy is ready.

### B. Linux Desktop Antigravity

```bash
./install-linux.sh                        # Auto-detects common paths such as /opt/Antigravity, /usr/share/antigravity
./install-linux.sh --app=/path/to/app     # Custom extracted or AppImage directory
```

Uninstall:

```bash
./uninstall-linux.sh
```

## Platform Layer Changes

| File | Change |
|---|---|
| `src/util/platform.mjs` | Added `IS_LINUX` and `IS_POSIX` constants |
| `src/util/paths.mjs` | Added common Linux host directories, ELF path `resources/bin/language_server`, and `detectHost` detection |
| `src/util/hostfind.mjs` | Added Linux `pgrep` + `/proc/<pid>/exe` process tracing and common installation directory probing |
| `src/layers/egress.mjs` | On Linux, instead of falling back to Windows `reg.exe`, gracefully degrades through `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` -> GNOME `gsettings` -> direct connection |
| `src/cli/app.mjs` | Resolves Linux host executable to `antigravity` / `Antigravity` instead of `.exe` |
| `src/probe/alive.mjs` / `src/util/launch.mjs` / `src/cli/divert.mjs` / `src/layers/update.mjs` | Added full native Linux support for `ss -ltnp` / `lsof` / `pgrep` / `pkill` / `spawn`, `chmod`, and `/etc/hosts` |
| `install-linux.sh` / `uninstall-linux.sh` / `.gitattributes` | Added one-click Linux install/uninstall scripts supporting `--cli-only` and desktop (`systemd --user` + `nohup` dual mode), and locked `*.sh` to pure LF via `.gitattributes` |
