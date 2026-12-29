#!/usr/bin/env bash
# Infinite-N Antigravity · macOS Uninstall (equivalent of uninstall.ps1)
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
PLIST_LABEL="com.agarmor.divert"
PLIST_PATH="$HOME/Library/LaunchAgents/$PLIST_LABEL.plist"

NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || { echo "[×] node not found, cannot uninstall."; exit 1; }

BUNDLE=""
for c in "/Applications/Antigravity.app" "$HOME/Applications/Antigravity.app"; do
  [ -d "$c/Contents/Resources" ] && BUNDLE="$c" && break
done

echo "[*] Quitting Antigravity"
osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
sleep 2
pkill -x Antigravity >/dev/null 2>&1 || true
pkill -x language_server >/dev/null 2>&1 || true
sleep 1

echo "[*] Stopping proxy and removing launchd auto-start"
UID_NOW="$(id -u)"
launchctl bootout "gui/$UID_NOW/$PLIST_LABEL" >/dev/null 2>&1 || true
rm -f "$PLIST_PATH"
"$NODE_BIN" "$CLI" divert stop >/dev/null 2>&1 || true

echo "[*] Unfreezing updater (restoring app-update.yml)"
"$NODE_BIN" "$CLI" update unfreeze --apply || echo "    [!] Unfreeze failed (may not have been frozen); continuing to uninstall remaining layers"

echo "[*] Rolling back layer by layer"
"$NODE_BIN" "$CLI" uninstall --apply

if [ -n "$BUNDLE" ]; then
  echo "[*] ad-hoc re-signing ${BUNDLE} (restoring bytes != restoring signature; must re-sign to launch again; language_server must be signed separately as --deep does not sign it)"
  codesign --force --sign - "$BUNDLE/Contents/Resources/bin/language_server" || echo "    [!] language_server signing failed"
  codesign --force --deep --sign - "$BUNDLE" || echo "    [!] Re-signing failed; run manually: codesign --force --deep --sign - \"$BUNDLE\""
fi

echo ""
echo "[√] Restored to unarmored state. You can reopen Antigravity (ad-hoc signed version)."
echo "    To return to the official signed version: delete and reinstall the official package; state/ and logs/ are backups/logs from this tool and can be deleted manually."
