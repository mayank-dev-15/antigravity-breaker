# Usage

Exit codes: `0` normal · `1` needs attention · `2` fatal · `3` skipped / cooldown.

## Install

```powershell
node bin/agarmor.mjs install              # Dry run only, no disk writes
node bin/agarmor.mjs install --apply --force
node bin/agarmor.mjs divert start
node bin/agarmor.mjs app start --cdp=9222
node bin/agarmor.mjs verify
```

`--force` only bypasses cooldown and `near` shape; `--force-foreign` is required to touch an unfamiliar shape.
`--layer=` installs a single layer: `baseline rules hooks ide binary update`.

Uninstall: `node bin/agarmor.mjs uninstall --apply`.

## Inspect

```powershell
node bin/agarmor.mjs status       # One-line summary per layer
node bin/agarmor.mjs verify       # Layer-by-layer verification
node bin/agarmor.mjs doctor       # Environment gate (run before writing exe)
node bin/agarmor.mjs host probe   # Shape and anchor coverage
```

## Self-Heal

```powershell
node bin/agarmor.mjs ensure --apply     # Re-apply any drifted layers
node bin/agarmor.mjs rollback --layer=ide
node bin/agarmor.mjs reanchor --apply   # Re-find anchors after an upgrade
```

`ensure` is idempotent; `app start` automatically ensures the proxy is alive on startup and restores `asar` if it cannot start (better to lose armor than lose login).

## Daily Operations

```powershell
node bin/agarmor.mjs divert status|start|stop
node bin/agarmor.mjs app status|start|stop|restart
node bin/agarmor.mjs update status|freeze|unfreeze
node bin/agarmor.mjs badge status|push|check
node bin/agarmor.mjs armor status|edit|reset
```

## Switch Frames

```json
{ "divert": { "frame": "home" } }
```

After editing, run `divert stop` -> `divert start`. Options: `home` (default) · `policy` (original English policy) · `protocol` (XML) · `note` (plain note).
Setting `divert.heal` to off limits each turn to a single upstream call; if `state/heal-off` exists, remediation is completely disabled.

## Test

```powershell
node --test --test-force-exit "tests/*.test.mjs"
node bin/agarmor.mjs selftest
```

`assets/bank/mock.jsonl` is the offline test bank; `probe measure` outputs dose-response metrics.
