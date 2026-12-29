#!/usr/bin/env bash
# MAYANK Antigravity · Linux Install (supports headless server agy CLI and Linux desktop Antigravity)
# Usage:
#   ./install-linux.sh              # Auto-detect: full install if desktop exists, otherwise agy CLI mode
#   ./install-linux.sh --cli-only   # Install agy CLI only (L0 baseline + L1 rules + L2 hooks + L6 agy CLI + persistent proxy)
#   ./install-linux.sh --app=/opt/Antigravity
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
SERVICE_NAME="agarmor-divert.service"
SERVICE_DIR="$HOME/.config/systemd/user"
SERVICE_PATH="$SERVICE_DIR/$SERVICE_NAME"
PID_FILE="$KIT/state/linux-divert.pid"
CLI_ONLY=0
APP_ARG=""

for arg in "$@"; do
  case "$arg" in
    --cli-only) CLI_ONLY=1 ;;
    --app=*) APP_ARG="$arg" ;;
    -h|--help)
      echo "Usage: $0 [--cli-only] [--app=<Antigravity-directory>]"
      exit 0
      ;;
  esac
done

fail() {
  echo ""
  echo "[×] $1"
  [ -n "${2:-}" ] && echo "    $2"
  echo ""
  exit 1
}

echo "=============================================="
echo "  MAYANK Antigravity · Install (Linux)"
echo "  Source: https://github.com/mayank-dev-15/antigravity-breaker"
echo "=============================================="
echo ""

# 1) Pre-check: Node >= 20
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || fail "Node.js not detected (version 20 or newer required)." "Install Node 20+ and re-run."
MAJOR="$("$NODE_BIN" -e "process.stdout.write(process.versions.node.split('.')[0])" 2>/dev/null)"
[ "${MAJOR:-0}" -ge 20 ] || fail "Node version too old: $("$NODE_BIN" -v)" "Version 20+ required; please upgrade and re-run."
[ -f "$CLI" ] || fail "Incomplete package, missing $CLI" "Re-clone the full repository."

# 2) Determine install mode: desktop vs headless agy CLI
HAS_DESKTOP=0
if [ "$CLI_ONLY" -eq 0 ]; then
  if [ -n "$APP_ARG" ]; then
    "$NODE_BIN" "$CLI" host probe "$APP_ARG" >/dev/null 2>&1 && HAS_DESKTOP=1
  else
    "$NODE_BIN" "$CLI" host probe >/dev/null 2>&1 && HAS_DESKTOP=1
  fi
  if [ "$HAS_DESKTOP" -eq 0 ]; then
    echo "[*] Linux desktop Antigravity not detected; switching automatically to agy CLI mode (--cli-only)"
    CLI_ONLY=1
  fi
fi

# 3) Back up current state
TS="$(date +%Y%m%d-%H%M%S)"
BK="$KIT/state/pre-install-$TS"
mkdir -p "$BK" "$KIT/logs"
for f in "$HOME/.gemini/config/config.json" "$HOME/.gemini/config/AGENTS.md" \
         "$HOME/.gemini/config/hooks.json" "$HOME/.gemini/hooks.json" "$HOME/.agents/hooks.json" \
         "$HOME/.bashrc" "$HOME/.zshrc"; do
  [ -e "$f" ] && cp -p "$f" "$BK/$(echo "${f#$HOME/}" | tr '/' '_')"
done
echo "[*] Current state backed up to $BK"

# 4) Layered install
if [ "$CLI_ONLY" -eq 1 ]; then
  echo "[*] Starting install (L0 baseline / L1 rules / L2 hooks / L6 agy CLI)"
  "$NODE_BIN" "$CLI" install --layer=baseline,rules,hooks,cli --apply \
    || fail "agy CLI mode installation failed (see output above)." "Verify agy CLI is installed (~/.local/bin/agy.real or ~/.gemini/bin/agy)."
else
  echo "[*] Exiting running Antigravity (if any)"
  pkill -x antigravity >/dev/null 2>&1 || true
  pkill -x Antigravity >/dev/null 2>&1 || true
  pkill -x language_server >/dev/null 2>&1 || true
  sleep 2
  echo "[*] Starting full install (rules / hooks / endpoint divert / badge / adjudicator patch / agy CLI / freeze updater)"
  if [ -n "$APP_ARG" ]; then
    "$NODE_BIN" "$CLI" install --apply --force "$APP_ARG" || fail "Some layers failed during installation (see output above)."
  else
    "$NODE_BIN" "$CLI" install --apply --force || fail "Some layers failed during installation (see output above)."
  fi
fi

# 5) Start persistent proxy: prefer systemd --user, fall back to nohup daemon in containers/no-systemd environments
PORT="$("$NODE_BIN" -e "const fs=require('fs');try{const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8').replace(/^\uFEFF/,''));console.log(c?.divert?.port||50100)}catch{console.log(50100)}" "$KIT/agarmor.config.json" 2>/dev/null || echo 50100)"

start_nohup() {
  if [ -f "$PID_FILE" ]; then
    OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
    [ -n "$OLD_PID" ] && kill "$OLD_PID" >/dev/null 2>&1 || true
    rm -f "$PID_FILE"
  fi
  nohup "$NODE_BIN" "$CLI" divert run --port="$PORT" >>"$KIT/logs/linux-divert.log" 2>&1 </dev/null &
  echo $! > "$PID_FILE"
}

PROXY_MGR="nohup"
if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
  echo "[*] Registering systemd --user persistent proxy (port ${PORT})"
  mkdir -p "$SERVICE_DIR"
  cat > "$SERVICE_PATH" <<UNIT
[Unit]
Description=AgArmor Local Divert Proxy
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$KIT
ExecStart=$NODE_BIN $CLI divert run --port=$PORT
Restart=always
RestartSec=3
StandardOutput=append:$KIT/logs/systemd-out.log
StandardError=append:$KIT/logs/systemd-err.log

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload >/dev/null 2>&1 || true
  if systemctl --user enable --now "$SERVICE_NAME" >/dev/null 2>&1; then
    systemctl --user restart "$SERVICE_NAME" >/dev/null 2>&1 || true
    PROXY_MGR="systemd --user"
  else
    echo "[!] systemd --user enable failed; falling back to background nohup"
    start_nohup
  fi
else
  echo "[*] No active systemd --user session detected; starting proxy with background nohup (port ${PORT})"
  start_nohup
fi

# 6) Pure HTTP liveness check
ALIVE=""
for _ in $(seq 1 20); do
  if command -v curl >/dev/null 2>&1; then
    curl -fsS "http://127.0.0.1:$PORT/__agarmor_alive" >/dev/null 2>&1 && ALIVE=1 && break
  else
    "$NODE_BIN" -e "fetch('http://127.0.0.1:$PORT/__agarmor_alive').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1 && ALIVE=1 && break
  fi
  sleep 0.5
done

if [ -z "$ALIVE" ]; then
  if [ "$CLI_ONLY" -eq 0 ]; then
    echo "[!] Proxy failed to start; restoring app.asar first to prevent login loss"
    "$NODE_BIN" "$CLI" rollback --layer=ide >/dev/null 2>&1 || true
  fi
  fail "Local proxy failed to start (no response on 127.0.0.1:${PORT})." "Check $KIT/logs/divert.log and $KIT/logs/systemd-err.log or linux-divert.log."
fi
echo "[*] Proxy is running (127.0.0.1:${PORT}, managed by: ${PROXY_MGR})"

# 7) Layered verification
echo ""
if [ "$CLI_ONLY" -eq 1 ]; then
  "$NODE_BIN" "$CLI" verify --layer=hooks || true
  "$NODE_BIN" "$CLI" verify --layer=cli || true
  echo ""
  echo "[√] Linux agy CLI installation complete."
  echo "    Run 'source ~/.bashrc' (or 'source ~/.zshrc') or reopen your terminal for divert env vars to take effect."
  echo "    Verify with: agy -p \"self-check\""
else
  "$NODE_BIN" "$CLI" verify || true
  echo ""
  echo "[√] Linux installation complete. Restart Antigravity and start a new session to verify."
fi
