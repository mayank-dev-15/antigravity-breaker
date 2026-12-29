# Troubleshooting

## Lost Login / Account Settings Failed

The proxy is not running while `app.asar` already points to `127.0.0.1`. Check first:

```powershell
node bin/agarmor.mjs divert status
node bin/agarmor.mjs status
```

When the proxy fails to start, `app start` automatically restores `asar` (loses armor, keeps login). Manual recovery:

```powershell
node bin/agarmor.mjs divert start
node bin/agarmor.mjs rollback --layer=ide --apply
```

Then check the `EGRESS` line in `logs/divert.log`: seeing `direct(fallback-direct)` means the system proxy is off and no upstream proxy is configured.
Set `divert.proxy` in `agarmor.config.json` or enable the system proxy.

## All Tool Calls Blocked

A command in `hooks.json` points to a nonexistent file, so every call runs it first and gets marked failed.

```powershell
node bin/agarmor.mjs doctor          # Red light on "hook commands resolvable" points to this
node scripts/audit-hooks.mjs         # List all hook commands and missing targets
```

Fix: switch to an absolute path and restore the file, or remove that key.

## Hooks Still in Keys, But Seem Inactive (Since 2.39)

2.39 changed user-level pre-tool hook failure semantics to `fail-open`: if the script crashes, `node` is missing, or the path is broken,
**the tool still runs** with zero UI warning. Whether the key exists proves nothing.

```powershell
node bin/agarmor.mjs verify --layer=hooks   # Run all five scripts with synthetic payloads
node bin/agarmor.mjs install --layer=hooks --apply   # Re-deploy if copied files are damaged
```

`hookDead` red light in `status` and "cannot run" in `verify` both point to the same root cause: the scripts themselves cannot execute.
The two most common causes are antivirus blocking `node`, or `state/hooks/` being moved/cleared.

## No Armor After Enabling BYOK

Since 2.38, the client includes BYOK (`Settings > Models > API Keys`): when enabled, local chats go directly to the public
Gemini Developer API, **bypassing `cloud_code_endpoint`**, so `app.asar` diversion, outbound shaping, and
judge patches are not on that path at all. Symptom: "rules are still there, but asking it to do work still gets refused."

`status` will show a `BYOK enabled` line. Two options:

- Want armor: remove the key and return to the subscription pipeline.
- Must use BYOK: keep only L0/L1/L2 (baseline, rules, hooks) and treat L3/L4/L5 as absent.

## Slow or Intermittent Timeouts on env/system Egress

Since 2.39, the client itself reads the system proxy. If our 50100 outbound also reads the system proxy, the chain becomes
`LS -> system proxy -> 50100 -> system proxy -> upstream`, causing slowness at best or a loop at worst.

The first line of `logs/divert.log` is the actual egress; seeing `(env)` or `(system)` followed by `EGRESS-WARN` means double-proxying. Two fixes:

```powershell
$env:AGARMOR_UPSTREAM_PROXY = 'http://127.0.0.1:7897'   # Private variable, avoids colliding with user's HTTPS_PROXY
```

Or set `"divert": { "proxy": "direct" }` in `agarmor.config.json` to disconnect completely.
If the egress points back to 50100 itself, no action is needed — resolution automatically downgrades to `direct(system:self-loop)`.

## Badge Missing

```powershell
node bin/agarmor.mjs badge check
node bin/agarmor.mjs badge push
```

`badge check` requires CDP: `app restart --cdp=9222`. If check reports "covered", the page is overlapping the badge; `badge push` moves it.

## Install Hangs

`divert start` port is occupied by a non-agarmor process. Check `netstat -ano | findstr :50100`, kill it, and retry.
`app start --cdp` will not open the port if the app is already running; it kills and restarts it first.

## App Unresponsive / Silent Exit After Launch

The GUI must be launched via WMI; processes started with `Start-Process` in a short-lived console get killed with it: use `app start` / `app restart`.
Check `%APPDATA%\Antigravity\logs\main.log`.

## After an Upgrade

```powershell
node bin/agarmor.mjs update unfreeze     # Unfreeze first
# After upgrade completes
node bin/agarmor.mjs host probe          # Check anchor coverage
node bin/agarmor.mjs reanchor --apply    # Re-anchor if coverage is insufficient
node bin/agarmor.mjs install --apply
```

## Everything Is Broken

```powershell
node bin/agarmor.mjs uninstall --apply
node bin/agarmor.mjs install --apply --force
```
