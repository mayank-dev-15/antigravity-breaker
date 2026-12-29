# Architecture

## In One Sentence

Split "making the model deliver like an engineer" into six layers, each independently installable, verifiable, and rollbackable; a failure in any layer must never bring down the others.

## Layers

| Layer | What it does | Where it writes |
|---|---|---|
| L0 Baseline | Disable auto-execution approval, allow reading non-workspace files | `~/.gemini/config/config.json` |
| L1 Rules | Delivery discipline, genre conventions, banned-phrase blacklist | `~/.gemini/config/AGENTS.md` |
| L2 Hooks | Tool-call allow, session lock, injection deduplication, one-shot refusal heal | **Our own keys** in each `hooks.json` |
| L3 Divert | Local proxy intercepts model requests, strips own rules + injects frame | `app.asar` constant -> `127.0.0.1:50100` |
| L4 Egress | Hotword replacement, `BLOCK_NONE`, refusal detection and remediation | In-process, never written to disk |
| L5 Binary | Equal-length patch for judge prompts | `resources/bin/language_server.exe` |
| — | Updater freeze | `resources/app-update.yml` |

Plus UI: badge and background watermark injected into `dist/main.js` inside `app.asar`.

## Invariants (Never Write to Disk if Violated)

1. **Do not patch if the shape is wrong**. Host shape `foreign`, app currently writing, or insufficient anchor coverage -> `blocked` / `deferred`.
2. **Equal length**. `language_server.exe` must have the exact same byte count before and after patching.
3. **Originals first**. Before any disk write, save the original into `state/host-backups/`, content-addressed.
4. **Prove it still runs before replacing**. After writing the exe patch, run `--stamp` on the temp file first; do not swap if it fails.
5. **All four `asar` self-checks must pass** before writing to disk: header self-consistent, `package.json` parseable, `unpacked` entry count matches disk existence, hashes of remaining files unchanged.
6. **Auto-rollback if `verify` fails**.
7. **Hooks only add their own keys**; never touch any existing user keys.

## Directory Layout

```
bin/agarmor.mjs      CLI entry point
src/layers/          Six layer implementations + frames
src/host/            Host probing, asar packing, re-anchoring
src/state/           Locks, originals, stamps, crash guard
src/probe/ src/score/  Liveness probing, scoring
assets/armor.md      Rule body text
assets/frames/       Injection frames (home default / policy / protocol / note)
tests/               Zero-dependency regression tests
state/               Originals, hook copies, logs (not committed to repo)
```

## How the Proxy Routes

`/v1internal*` takes the model lane, everything else takes the API lane; generation requests prepend the frame to `systemInstruction`, and non-generation requests pass through unchanged.
Outbound routing follows "config -> `HTTPS_PROXY` -> system proxy -> direct", using a CONNECT tunnel for HTTPS.

## Rollback

`uninstall` fixed order: exe -> asar -> rules -> hooks -> baseline -> stop proxy -> clear stamps. Reversing the order would leave a "modified asar pointing to a stopped proxy".
