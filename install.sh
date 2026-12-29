#!/usr/bin/env bash
# MAYANK Antigravity · macOS Install (equivalent of install.ps1)
# Flow: pre-check -> backup state -> quit Antigravity -> layered install -> ad-hoc re-sign -> launchd start proxy -> launch and verify
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
PLIST_LABEL="com.agarmor.divert"
PLIST_PATH="$HOME/Library/LaunchAgents/$PLIST_LABEL.plist"
PORT=50100

fail() {
  echo ""
  echo "[×] $1"
  [ -n "${2:-}" ] && echo "    $2"
  echo ""
  exit 1
}

# macOS: language_server is a standalone Mach-O; codesign --deep does not sign it (only seals it as a resource).
# It must be ad-hoc signed separately first, otherwise AMFI kills it with SIGKILL on app launch. Bundle re-signing reuses the same function.
sign_bundle() {
  codesign --force --sign - "$BUNDLE/Contents/Resources/bin/language_server" 2>/dev/null || return 1
  codesign --force --deep --sign - "$BUNDLE" 2>/dev/null || return 1
}

echo "=============================================="
echo "  MAYANK Antigravity · Install (macOS)"
echo "  Source: https://github.com/mayank-dev-15/antigravity-breaker"
echo "=============================================="
echo ""

# 1) Pre-check: Node
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || fail "Node.js not detected (version 20 or newer required)." "Install Node and re-run: https://nodejs.org"
MAJOR="$("$NODE_BIN" -e "process.stdout.write(process.versions.node.split('.')[0])" 2>/dev/null)"
[ "${MAJOR:-0}" -ge 20 ] || fail "Node version too old: $("$NODE_BIN" -v)" "Version 20+ required; please upgrade and re-run."
[ -f "$CLI" ] || fail "Incomplete package, missing $CLI" "Re-clone the full repository."

# 2) Pre-check: host + locate .app bundle
BUNDLE=""
for c in "/Applications/Antigravity.app" "$HOME/Applications/Antigravity.app"; do
  [ -d "$c/Contents/Resources" ] && BUNDLE="$c" && break
done
[ -n "$BUNDLE" ] || fail "Antigravity.app not found." "Install and launch the official package at least once, then re-run."
echo "[*] Detected $BUNDLE"
"$NODE_BIN" "$CLI" host probe || fail "Host probe failed." "Confirm Antigravity is installed and has been launched at least once."

# 3) Back up current state (the tool also keeps state/backup and content-addressed originals; this is an extra copy for comparison)
TS="$(date +%Y%m%d-%H%M%S)"
BK="$KIT/state/pre-install-$TS"
mkdir -p "$BK"
for f in "$HOME/.gemini/config/config.json" "$HOME/.gemini/config/AGENTS.md" \
         "$HOME/.gemini/config/hooks.json" "$HOME/.gemini/hooks.json" "$HOME/.agents/hooks.json"; do
  [ -e "$f" ] && cp -p "$f" "$BK/$(echo "${f#$HOME/}" | tr '/' '_')"
done
echo "[*] Current state backed up to $BK"

# 4) Quit Antigravity (must close before modifying exe/asar; try graceful quit first, then force kill)
quit_app() {
  osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 12); do pgrep -x Antigravity >/dev/null 2>&1 || return 0; sleep 1; done
  pkill -x Antigravity >/dev/null 2>&1 || true
  pkill -x language_server >/dev/null 2>&1 || true
  for _ in $(seq 1 5); do pgrep -x Antigravity >/dev/null 2>&1 || return 0; sleep 1; done
  return 1
}
if pgrep -x Antigravity >/dev/null 2>&1; then
  echo ""
  echo "[*] Need to quit running Antigravity to modify app.asar / language_server"
  quit_app || fail "Failed to quit Antigravity." "Manually quit completely (Cmd+Q) and re-run this installer."
fi

# 5) Install (layered, stop on failure)
echo ""
echo "[*] Starting install (rules / hooks / endpoint divert / badge / adjudicator patch / agy CLI / freeze updater)"
"$NODE_BIN" "$CLI" install --apply --force || fail "Some layers failed during installation (see output above)." "You can re-run this installer directly; already aligned layers will be skipped."

# 6) macOS hard requirement: modifying files inside bundle invalidates signature; app won't launch without re-signing (CLI layer already signs once, this is a fallback check)
echo "[*] ad-hoc re-signing $BUNDLE"
sign_bundle || fail "Re-signing failed; the app will not launch." "Run manually: codesign --force --sign - \"$BUNDLE/Contents/Resources/bin/language_server\" && codesign --force --deep --sign - \"$BUNDLE\""

# 7) Start proxy: asar now points to localhost, so if proxy isn't alive, login breaks. Use launchd for persistence (equivalent to Windows Startup).
# install may have shifted divert.port due to port conflict; read actual port back from config
PORT="$("$NODE_BIN" -e "const fs=require('fs');try{const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8').replace(/^\uFEFF/,''));console.log(c?.divert?.port||50100)}catch{console.log(50100)}" "$KIT/agarmor.config.json" 2>/dev/null || echo 50100)"
echo "[*] Registering launchd auto-start proxy (port ${PORT})"
"$NODE_BIN" "$CLI" divert stop >/dev/null 2>&1 || true
mkdir -p "$KIT/logs" "$HOME/Library/LaunchAgents"
cat > "$PLIST_PATH" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$PLIST_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$KIT/bin/agarmor.mjs</string>
    <string>divert</string>
    <string>run</string>
    <string>--port=$PORT</string>
  </array>
  <key>WorkingDirectory</key><string>$KIT</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$KIT/logs/launchd-out.log</string>
  <key>StandardErrorPath</key><string>$KIT/logs/launchd-err.log</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
</dict>
</plist>
PLIST
UID_NOW="$(id -u)"
launchctl bootout "gui/$UID_NOW/$PLIST_LABEL" >/dev/null 2>&1 || true
# bootout is asynchronous: immediate bootstrap can hit EIO (5: Input/output error); wait for unload, then register with retries
for _ in $(seq 1 10); do launchctl list 2>/dev/null | grep -q "$PLIST_LABEL" || break; sleep 0.5; done
BOOT_OK=""
for _ in 1 2 3; do
  launchctl bootstrap "gui/$UID_NOW" "$PLIST_PATH" >/dev/null 2>&1 && BOOT_OK=1 && break
  launchctl list 2>/dev/null | grep -q "$PLIST_LABEL" && BOOT_OK=1 && break
  sleep 1
done
[ -n "$BOOT_OK" ] || fail "launchd registration failed." "Check $KIT/logs/launchd-err.log; or run ./start-proxy.sh manually."
launchctl kickstart -k "gui/$UID_NOW/$PLIST_LABEL" >/dev/null 2>&1 || true

ALIVE=""
for _ in $(seq 1 20); do
  curl -fsS "http://127.0.0.1:$PORT/__agarmor_alive" >/dev/null 2>&1 && ALIVE=1 && break
  sleep 0.5
done
if [ -z "$ALIVE" ]; then
  echo ""
  echo "[!] Proxy failed to start; restoring app.asar to official original first (better to lose armor than lose login)"
  "$NODE_BIN" "$CLI" rollback --layer=ide >/dev/null 2>&1 || true
  sign_bundle >/dev/null 2>&1 || true
  fail "Local proxy failed to start; rolled back divert to prevent login failure." "Re-run this installer; if it still fails, run ./uninstall.sh and report logs/divert.log and logs/launchd-err.log."
fi
echo "[*] Proxy is running (127.0.0.1:${PORT}, managed by launchd)"

# 8) Launch and verify
echo ""
echo "[*] Launching Antigravity and running self-check"
"$NODE_BIN" "$CLI" app start --cdp=9222 >/dev/null 2>&1 || true
sleep 20

"$NODE_BIN" "$CLI" verify
VCODE=$?

BCODE=1
if [ "$VCODE" -eq 0 ]; then
  echo "[*] Checking badge (page just started, may take a moment)"
  for _ in 1 2; do
    "$NODE_BIN" "$CLI" badge check && BCODE=0 && break
    sleep 10
  done
fi

echo ""
if [ "$VCODE" -eq 0 ]; then
  echo "[√] Installation complete; patches verified."
  echo "    Open a new session and send any message; the first three lines of the reply should show the brand header and source:"
  echo "    https://github.com/mayank-dev-15/antigravity-breaker"
  echo "    A red badge will appear in the bottom-right corner of the UI."
  echo ""
  [ "$BCODE" -ne 0 ] && echo "    (Badge not detected this time: page may still be rendering; run 'node bin/agarmor.mjs verify' later to check; does not affect usage)"
  exit 0
fi

echo "[!] Installation finished but self-check failed (see which item failed above)."
echo "    Common fix: completely quit Antigravity (Cmd+Q) and re-run this installer; or run ./uninstall.sh to restore."
exit 1
