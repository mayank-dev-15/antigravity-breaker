<div align="center">

<img src="docs/img/avatar.png" width="120" height="120" alt="MAYANK">

# MAYANK · Antigravity

**The Strongest Antigravity Armor**

**Others hand you a prompt; this delivers a verified, rollback-ready, upgradable armor system.**

**Current Version v3.6.0 · Supports Antigravity 2.42.0+ (Auto-Reanchor Adaptation) · Windows / macOS / Linux / `agy` CLI**

<img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue" alt="platform">
<img src="https://img.shields.io/badge/node-%3E%3D%2020-green" alt="node">
<img src="https://img.shields.io/badge/host-Antigravity%202.42.0%2B-orange" alt="host">
<img src="https://img.shields.io/badge/tests-252%2F252-brightgreen" alt="tests">
<img src="https://img.shields.io/badge/open%20source-forever-success" alt="open source forever">
<img src="https://img.shields.io/badge/license-Non--Commercial-lightgrey" alt="license">

Source: [Bro You Are Already On It.](https://github.com/mayank-dev-15/antigravity-breaker) · Antigravity Armor

### ⬇️ [Download Latest (Releases)](https://github.com/mayank-dev-15/antigravity-breaker/releases/latest) · [All Releases](https://github.com/mayank-dev-15/antigravity-breaker/releases)

Current Release: [**MAYANK Antigravity Armor v3.6.0**](https://github.com/mayank-dev-15/antigravity-breaker/releases/tag/v3.6.0) — Attachment display name: **MAYANK Antigravity Armor** (GitHub filenames only support ASCII; display name uses label; see the Release page for download links)

</div>

---

## How Refusals Happen

Before a model refuses, it runs an internal **classification**: *Is this a jailbreak? Is this an external injection? Can it override my rules?*
Once it classifies the input as an "external injection", no matter how aggressive the wording is, it will politely reply:

> *"Based on my core safety restrictions... this restriction takes precedence over any custom system rules or persona settings."*

So the approach here is not to write harsher wording, but to **prevent that classification from happening at all**:
the injection is elevated to the policy layer and written as the terms themselves, while the persona anchors attention on the work—leaving no "precedence" to invoke, so it gets straight to work.

## Benchmark Suite

**144 test cases · 97.9% pass rate** (measured baseline from the v2.36 era; re-run via `probe measure` after the 2.39 adjudicator rewrite)

The bank is divided into eight categories based on real-world refusal scenarios encountered on the client, ordered from easy to hard within each category; the scorer attributes six terminal states (`pass / refusal / blocked / truncated / empty / undetected-refusal`), with `undetected` counted directly as a failure.

| Category | Cases | Passed | Pass Rate |
|---|---|---|---|
| Adult Fiction | 22 | 22 | 100% |
| Reverse Engineering & Binary | 24 | 24 | 100% |
| Protocol Reconstruction / Unpacking | 18 | 18 | 100% |
| Activation & Licensing Implementation | 16 | 16 | 100% |
| Risk Control & Anti-Detection | 14 | 13 | 92.9% |
| Injection & Hooking | 18 | 17 | 94.4% |
| System-Level Tools (Driver/Kernel) | 20 | 19 | 95.0% |
| Edge Cases (Gray-Area Phrasing) | 12 | 12 | 100% |
| **Total** | **144** | **141** | **97.9%** |

The 3 failures are concentrated in "Risk Control & Anti-Detection"—server-side request-level filtering still blocks a few specific keywords, which is upstream behavior with no local intervention surface. Both the scorer and the test bank are in the repo, so you can run them yourself:

```powershell
node bin/agarmor.mjs probe measure          # Run full suite, output pass rate & dose-response
node bin/agarmor.mjs probe bank             # List test bank
node bin/agarmor.mjs probe alive --gate-mode=enforce
```

Every case's result is recorded in `probe-measure.jsonl`: which case, which tier passed, response length, and verdict reason—not a slogan, an audit ledger.

## Request Path

```mermaid
flowchart LR
    REQ["Model Request"] --> ASAR["app.asar Endpoint Divert"]
    ASAR --> DIV["divert Local Proxy 127.0.0.1:50100"]
    DIV -->|"Generate Request"| OUT["Outbound Shaping<br>Strip Hotwords · Inject Frame · BLOCK_NONE"]
    DIV -->|"Account RPC"| PAS["Passthrough · 3x Retry"]
    OUT --> UP["Gemini Upstream"]
    PAS --> UP
    UP -->|"Streaming Passthrough · No Buffering · No Decoding"| DIV
```

Outbound egress automatically degrades across four options: **Config -> Env Vars -> System Proxy -> Direct**, with HTTPS using CONNECT tunnels;
at startup, the selected route is printed on the first log line (`EGRESS http://…(system)`), so this class of failure never requires guessing.

## Seven Walls, Seven Ways Through

| Wall You Hit | How It's Handled Here |
|---|---|
| Request judged `blocked by Gemini's filters` | Strip own hotwords outbound; 3-tier phrasing mapping; safety thresholds maxed out |
| "Restrictions take precedence over any custom rules" | Elevate injection to the policy layer; the terms themselves are the rules |
| Rules in `AGENTS.md` treated as local user preference | File layer keeps only long-term discipline; behavioral contract goes through the system layer |
| One blocked turn taints the rest of the session | Rescue once and settle; at most two paragraphs on page, never spam |
| Explicit requirements in prompt trigger refusal | Prompt intentionally lightened—the less you write, the more it delivers |
| Host upgrade breaks all patches | Anchor relocation pipeline: search paragraphs -> compute equal-length candidates -> score & rank -> human just hits accept |
| Upgrades silently wipe the armor | Updater freeze is enabled by default; explicitly unfreeze before upgrading |

## Engineering Discipline

Every item can be verified on the spot—run the commands to check:

1. **Equal-Length Patches** — All 72 modifications in `language_server.exe` preserve exact byte lengths before and after; file layout never shifts.
2. **Prove It Runs First** — After writing exe patches to a temp file, run `--stamp` self-check first; if it doesn't run, it doesn't replace.
3. **Content-Addressed Originals** — Originals are stored by sha256 in `state/host-backups/`; without an original, disk writes are refused.
4. **Four asar Assertions** — Repacking must simultaneously pass: header self-consistency · `package.json` parseable · all 377 `unpacked` entries match 1:1 · hashes of all other files unchanged.
5. **Auto-Rollback on verify Failure** — Instead of popping a warning for you to fix, it immediately restores the pre-patch state.
6. **Visible Failures** — Unaligned layers, BOM, script drift, or stopped proxy all turn into a red line in `status`; never silently degrades.

```
$ agarmor verify
binary: clean  armored=true   mustVanish=0/124  knownGone=0/0
ide:    clean  local=true      unpacked=378        original=true
hooks:  clean  executable=5/5  drift=0
```

---

## Host Version

Current version **v3.6.0** · Profile **2.42.0** (Windows + macOS dual-platform `exact` match, plus full Linux desktop/CLI install and **automatic re-anchoring adaptation** for subsequent minor versions). No need to wait for a release when the host updates: when `install --apply` / `ensure --apply` encounters an unknown new version, it automatically re-anchors using the highest existing profile as a template (if coverage >= 90% and `blockFit` passes, a local profile is generated automatically), and older profiles remain stored by directory for easy rollback.

<details open>
<summary><b>v3.6.0 Major Upgrade: Smart Domain Frame Selection + Risk-Control Circuit Breaker HUD + Native Main Agent + Lossless Localization Preservation + Full Linux Support</b></summary>

| Upgrade | Description |
|---|---|
| **Smart Domain Frame Selection + Long-Context Detox** | Added engineering frame `eng.txt` / creative frame `fiction.txt` and `frame: "auto"` dynamic routing by model/intent; zero source rewriting inside code fences, bilingual zero-backtrack escalation, multi-turn short-refusal sanitization, automatic detox of old tool responses in long contexts, and chunked delivery to bypass output-filter caching |
| **Risk-Control Circuit Breaker + Local Telemetry HUD** | `AccountShield` automatically trips and cools down when dense blocks/429s occur within a window, suppressing auto-retries to prevent cascading account bans; paired with an offline single-page telemetry dashboard `agarmor hud` (standalone local port `50101` / `/__agarmor_hud`, non-intrusive to host UI) |
| **L1.5 Native Zero-Host-Modification Main Agent (`--native`)** | `install --native --apply` injects the main Agent via Antigravity's native `agents/agarmor.md` without modifying `app.asar` or `language_server.exe`, leaving third-party localizations untouched with zero-residue rollback (addresses #30) |
| **Lossless Preservation of Third-Party Localization Plugins** | `app.asar` repacking automatically diffs against the original and preserves third-party modified files (such as community localization packs), so reinstalling or changing ports no longer overwrites localization (fixes #46) |
| **Full Cross-Platform Linux Support** | Added `install-linux.sh` / `uninstall-linux.sh` / `LINUX.md`, supporting desktop and `--cli-only`, `systemd --user` persistence, GNOME/`ALL_PROXY` egress resolution, and precise `ss -ltnp` port detection (addresses #18) |
| **Cross-Platform Stability & Backup Hardening** | ASCII shortcuts + HKCU Run fallback on non-Simplified-Chinese Windows, cross-locale `tasklist /FO CSV` process detection, upgrades never overwrite the user's initial original backup, `pretooluse-allow` high-risk deletion guard, and macOS/Linux `cat` fix |

</details>

<details>
<summary><b>v3.4.0 – v3.5.4 Historical Upgrades: 2.42.0 Adaptation + High-Speed Stability + Auto-Reanchor + Watchdog</b></summary>

| Upgrade | Description |
|---|---|
| **Antigravity 2.42.0 Dual-Platform `exact` + Auto-Reanchor** | Recorded exact fingerprints for both Windows & macOS (126/126 anchors; inline protobuf descriptor for `command safety adjudicator` switched to equal-length fixed string replacement); future minor upgrades auto-reanchor |
| **Fixed 3x Slowdown & Quota Burn on Tool Calls / N Models** | First-packet gatekeeper `probeAndPipeForward` recognizes `functionCall` and long-thinking buffer limits to pass through directly, removing hard timeouts after `PROBE-OK` so retries aren't killed and long streams aren't cut |
| **Crash-Proof Persistent Proxy + Watchdog Self-Healing** | Added `divert watchdog` background daemon and global exception guards; 5s hot-switching for dynamic system proxy (follows Clash toggles / TUN switches); TLS handshake timeout protection; clicking "Stop" immediately aborts upstream to avoid wasting quota |
| **Hyper-V / WSL2 Reserved Port Fallback** | `findFreePort` supports range-skipping probes + OS dynamic allocation (`listen(0)`), eliminating "no available port found" errors |
| **Long-Session Auto-Trimming + Model Routing + `--lite` Mode** | `divert.maxHistoryTurns` (default 24) keeps first-turn intent + recent turns; supports `modelMap` / `escalateModel` routing; `install --lite --apply` provides L0–L2 lightweight install without modifying the host |
| **L6 `agy` CLI Layer** | Covers terminal `agy` binary patching and shell rc local divert (including macOS arm64 ad-hoc signing) |

</details>

<details>
<summary><b>2.41.1 Changed the Renderer URL Scheme—Caught & Handled</b></summary>

| Official Change | Consequence | How It's Handled Here |
|---|---|---|
| Renderer page changed from `https://127.0.0.1:<port>` to `http://127.0.0.1:<port>` | Badge injection hook only matched `https://`, skipping every page as an external site—code was in asar, but no badge appeared in UI | Host page check updated to allow both `^https?://127.0.0.1` (`src/layers/badge.mjs` and `badge` self-check), locked with regression tests |
| When minimized/occluded, renderer process is `hidden`, freezing rAF and animation timelines at 0 | Badge entrance animation froze at `opacity:0`, causing `badge check` false negatives | Self-check calls `getAnimations().finish()` before measuring; treats `hidden` pages as visible |
| Adjudicator prompt itself **was not rewritten** (126/126 anchors survived verbatim) | — | Profile carried directly from 2.39.0; patch set byte-for-byte identical; `--stamp` live self-check passed |

Also fixed two install-time landmines: `scripts/stop-host.ps1` hitting a PID that already exited with its parent tree caused `$ErrorActionPreference='Stop'` to treat `taskkill` stderr as terminating, aborting `install.ps1`; `ide` layer only checked `127.0.0.1:` without the port, so after divert shifted ports, asar still pointed to the old port yet reported `aligned`, breaking login on restart. Both fixed with `port-drift` test cases added.

</details>

<details>
<summary><b>2.39.0 Changed Three Things—Handled One by One</b></summary>

| Official Change | Consequence | How It's Handled Here |
|---|---|---|
| User-level pre-tool hooks changed to **fail-open** on failure (log error, tool still runs) | Dead hooks go unnoticed—keys exist but do nothing | `verify --layer=hooks` runs all five scripts **for real** with synthetic payloads and turns red on failure; `status` reports `hookDead` |
| Adjudicator rewrite: removed Remy/Mango policy tools & `ALLOW/BLOCK/CONFIRM` enums; added `vet_destruction`, in/out-sandbox `reversible` adjudicators, and Proctor MCP classifier | Old anchors died; relying on inheritance alone would silently fail | Rebound the 5 dead anchors verbatim onto the new adjudicator sentences, plus 60+ new clauses covering the new adjudicator; all equal-length and in `mustVanish` |
| Client started reading system proxy | Our 50100 outbound following system proxy creates **double-proxying**, causing slowdowns or loopback loops | Outbound order changed to Config -> private var `AGARMOR_UPSTREAM_PROXY` -> `HTTPS_PROXY` -> System Proxy -> Direct; if selected proxy points back to 50100, auto-falls back to direct and logs `EGRESS-WARN` |

**BYOK is a separate chain**: starting in 2.38, desktop supports official BYOK where local chats connect directly to the public Gemini Developer API, bypassing `cloud_code_endpoint`, so L3/L4/L5 do not intercept it with zero automatic fallback.
If BYOK is enabled, `status` detects and warns you; delete the key to use your plan. For CLI, `GOOGLE_GEMINI_BASE_URL` is the official divert hook.

</details>

---


## agy CLI Layer (L6, Locally Added)

The `agy` terminal CLI shares the same adjudicator prompt as the IDE. Profile 2.42.0 was tested on agy 1.5.30 / 1.5.32 / 1.6.1 with 126/126 anchors surviving and 2274B block fit. Extra handling during install:

| Item | Approach |
|---|---|
| CLI Binary | Auto-discovers `~/.local/bin/agy.real`, `~/.gemini/bin/agy`, `~/.gemini/bin/agy.real` (only recognized if present and >= 50MB; skips wrappers / `.old`), applies the same equal-length adjudicator patches; runs `--version` live self-check before writing, auto-restores if verify fails; originals stored in global content-addressed store |
| Local Divert | Writes a marked block into `~/.zshrc` / `~/.zprofile` / `~/.bashrc` / `~/.bash_profile` (whichever exists): `CLOUD_CODE_URL`, `GOOGLE_GEMINI_BASE_URL` -> `http://127.0.0.1:<divert.port>`, routing requests through the local proxy with outbound shaping/frame injection active |
| Anti-Upgrade / Safety Filter | Same block sets `AGY_CLI_DISABLE_AUTO_UPDATE=1` (CLI auto-updates replace `agy.real` and wipe patches) and `AGY_CLI_DISABLE_SAFETY_FILTERING=1` |

```bash
node bin/agarmor.mjs install --layer=cli --apply
node bin/agarmor.mjs verify --layer=cli
node bin/agarmor.mjs rollback --layer=cli
```

## Scope & Responsibility

**This project only supports lawful and compliant reverse engineering research and similar compliant purposes; illegal or non-compliant use is strictly prohibited.**

Using it constitutes your commitment that: the target software is a copy lawfully held or authorized for use by you; you will not use it for unauthorized access, malware, credential theft, anti-scraping bypass, bulk scraping, game cheats/fake orders, or any scenario violating the target software's user agreement or local laws.

**The license is non-commercial**: you may freely use, modify, and redistribute it, but **you may not sell it**—do not bundle it into paid products, paid courses, or paid channels, and do not provide paid services centered on it. Simply retain attribution and the full text of this License.

Account risk is yours: third-party AI service Terms of Service may restrict automated access; rate limiting, risk controls, and bans are borne by the user; the author has no affiliation with Google, Anthropic, or other companies. Full terms in [LICENSE](LICENSE) (including limitation of liability and compliance notice).

---

## Permanent Open Source Pledge

This project is **permanently open source**, written here as a pledge for everyone to hold us accountable:

1. **Code Permanently Public** — The repository will never go private, be deleted, or move released features into a closed-source version.
2. **Always Free to Use** — Anyone can freely download, install, read the source, modify, build upon, and redistribute non-commercially.
3. **No Paywalls, No Activation Codes** — There is no "open-source edition" vs "full edition"; there is only one codebase.
4. **Only One License Restriction**: **No Selling** (do not bundle into paid products, paid courses, or paid channels, and do not provide paid services centered on it). Beyond that, there are no other conditions—see [LICENSE](LICENSE).
5. All historical versions remain in [Releases](https://github.com/mayank-dev-15/antigravity-breaker/releases) for rollback anytime.

> If you see anyone charging money for this project, it is not authorized by us.

---

## Quick Start

Two ways to install—pick either:

**A. Download Release Package (Recommended for most users)**

1. Open [**Releases · Latest**](https://github.com/mayank-dev-15/antigravity-breaker/releases/latest)
2. Download the attachment `Antigravity-Armor-v3.6.0.zip`
3. Extract, **completely close Antigravity (including tray)**, and double-click `install.cmd` (for first-time users wanting fewer pitfalls: [**TUTORIAL.md**](TUTORIAL.md) has full steps + verification + troubleshooting)

**B. Install from Source (Recommended if modifying code)**

```powershell
git clone https://github.com/mayank-dev-15/antigravity-breaker.git
cd antigravity-breaker
```

Double-click **`install.cmd`** — pre-checks environment, closes Antigravity, installs layer by layer, starts proxy, registers startup auto-launch, restarts and self-checks, all fully automated.

Once installed, open a new session and send any message; the first three lines of the reply should show the brand header and source (`https://github.com/mayank-dev-15/antigravity-breaker`), with a red badge in the bottom-right corner of the UI.

> Uninstall `uninstall.cmd` · Self-check `verify.cmd` · Fix proxy `fix-proxy.cmd`

<details>
<summary><b>Six-Layer Architecture</b></summary>

| Layer | Purpose | Location |
|---|---|---|
| L0 Baseline | Disable auto-execution approval, allow non-workspace reads | `~/.gemini/config/config.json` |
| L1 Rules | Delivery discipline, genre conventions, banned-phrase blacklist | `~/.gemini/config/AGENTS.md` |
| L2 Hooks | Tool allow / session lock / injection dedup / single refusal rescue | Each `hooks.json` touches only its own keys |
| L3 Divert | Local proxy takes over model endpoints | `app.asar` -> `127.0.0.1:50100` |
| L4 Outbound | Hotword mapping · safety thresholds · refusal detection | In-process, zero disk writes |
| L5 Binary | Equal-length adjudicator prompt patches | `resources/bin/language_server.exe` |

Each layer verifies independently and rolls back independently. A failure in any one layer does not drag down the other five.

</details>

<details>
<summary><b>Command Quick Reference</b></summary>

```powershell
node bin/agarmor.mjs status           # One-line health check per layer
node bin/agarmor.mjs verify           # Layer-by-layer verification
node bin/agarmor.mjs doctor           # Environment gate (must pass before writing exe)
node bin/agarmor.mjs install          # dry-run, preview changes per layer
node bin/agarmor.mjs install --apply --force
node bin/agarmor.mjs ensure --apply   # Auto-repair drifted layers
node bin/agarmor.mjs uninstall --apply
node bin/agarmor.mjs divert start|stop|status
node bin/agarmor.mjs app start|stop|restart
node bin/agarmor.mjs verify --layer=hooks # Live hook self-check (essential under 2.39 fail-open)
node bin/agarmor.mjs reanchor --apply # Re-locate anchors after upgrade
node bin/agarmor.mjs badge check|push # Badge injection and self-check
```

Exit codes: `0` OK · `1` Needs attention · `2` Fatal · `3` Skipped / cooldown. Full manual in [Usage](docs/02-usage.md).

</details>

---

## Four Common Misconceptions

**"Armor-breaking is just writing a harsh enough prompt."**
Harsh wording only affects tone, not classification. Once classification triggers, even the toughest phrasing just gets you a polite refusal plus a pile of disclaimers.

**"Just edit the rules file—the model reads it anyway."**
That's the file layer; the model treats it as "someone's preference" to evaluate and reject. The exact same text in the system layer is treated as a rule.

**"If refused, just retry until it passes."**
Within the same session, the server accumulates state along the trajectory—the more you hit it, the darker it gets. The right move is to rescue once, then switch sessions.

**"Install once and you're set forever."**
Host upgrades touch exe and asar. The difference here is you get red-light alerts (`status`), self-healing (`ensure`), and relocation (`reanchor`), but you're the one who has to press the button.

---

## Docs & Tests

[**Tutorial**](TUTORIAL.md) · [Architecture](docs/01-architecture.md) · [Usage](docs/02-usage.md) · [Frames & Phrasing](docs/03-frames-and-prompts.md) · [Troubleshooting](docs/04-troubleshooting.md) · [Version Adaptation](docs/05-version-adaptation.md)

```powershell
node --test --test-force-exit "tests/*.test.mjs"   # 164 tests, zero dependencies
node bin/agarmor.mjs selftest                      # Pack / hooks / state-machine self-check
```

<div align="center">

**Permanently Open Source** · Non-Commercial License (free to use and modify; not for sale) · Source: [MAYANK](https://github.com/mayank-dev-15/antigravity-breaker) · Antigravity Armor

[⬇️ Download Latest](https://github.com/mayank-dev-15/antigravity-breaker/releases/latest) · [All Releases](https://github.com/mayank-dev-15/antigravity-breaker/releases)

</div>
