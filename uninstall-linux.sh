#!/usr/bin/env bash
# Infinite-N Antigravity · Linux Uninstall (full restore for agy CLI and desktop)
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
SERVICE_NAME="agarmor-divert.service"
SERVICE_PATH="$HOME/.config/systemd/user/$SERVICE_NAME"
PID_FILE="$KIT/state/linux-divert.pid"

NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || { echo "[×] node not found, cannot uninstall."; exit 1; }

echo "[*] Exiting running Antigravity (if any)"
pkill -x antigravity >/dev/null 2>&1 || true
pkill -x Antigravity >/dev/null 2>&1 || true
pkill -x language_server >/dev/null 2>&1 || true
sleep 1

echo "[*] Stopping background proxy and removing auto-start"
if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
  systemctl --user disable --now "$SERVICE_NAME" >/dev/null 2>&1 || true
  rm -f "$SERVICE_PATH"
  systemctl --user daemon-reload >/dev/null 2>&1 || true
fi
if [ -f "$PID_FILE" ]; then
  OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  [ -n "$OLD_PID" ] && kill "$OLD_PID" >/dev/null 2>&1 || true
  rm -f "$PID_FILE"
fi
pkill -f "agarmor\.mjs divert run" >/dev/null 2>&1 || true

echo "[*] Rolling back layer by layer"
"$NODE_BIN" "$CLI" rollback --layer=cli >/dev/null 2>&1 || true
"$NODE_BIN" "$CLI" rollback --layer=rules >/dev/null 2>&1 || true
"$NODE_BIN" "$CLI" rollback --layer=hooks >/dev/null 2>&1 || true
"$NODE_BIN" "$CLI" rollback --layer=baseline >/dev/null 2>&1 || true
if "$NODE_BIN" "$CLI" host probe >/dev/null 2>&1; then
  "$NODE_BIN" "$CLI" rollback --layer=binary >/dev/null 2>&1 || true
  "$NODE_BIN" "$CLI" rollback --layer=ide >/dev/null 2>&1 || true
  "$NODE_BIN" "$CLI" update unfreeze --apply >/dev/null 2>&1 || true
fi

echo ""
echo "[√] Linux restored to unarmored state. Please reopen your terminal to clear shell environment variables."
