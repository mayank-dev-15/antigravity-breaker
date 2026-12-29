# Version Adaptation

Every time the host upgrades a version, `language_server.exe` and `app.asar` are reorganized as a whole. **All anchors dying is normal, not an accident.**
This workflow turns "reorganization" into accounted mechanical work rather than a full rewrite.

The adapted artifacts look like this: the profile goes into `profiles/hosts/<version>/profile.json`, and the re-anchor table is archived in
`profiles/_tables/<version>.reanchor.mjs`. The next version starts from this version's profile, not from an earlier table —
some sentences in older tables were already hand-edited in the previous version, and starting from an old table throws away all those hand-edits (2.39 was rescued this way:
starting from 2.34's old table only kept 56 alive, while starting from 2.36's profile kept 59 alive).

**Not every version needs re-anchoring.** 2.41.1 is a counterexample: the judge prompts didn't change a single character, all 126 original anchor strings were intact,
`build-profile --from=2.39.0` yielded 0 dead anchors and a 2274B block patch fitting equal-length, so the profile could be carried over directly.
So step one is always "measure first" — decide after measuring whether to carry over directly or go to section two.

What truly does not travel with the patch set are **the host's own implementation changes** (rendering layer approach, ports, hook semantics, endpoint modules),
which aren't visible in upstream release notes and can only be discovered by installing and testing. What we hit in 2.41.1 was the rendered page changing from
`https://127.0.0.1` to `http://127.0.0.1`, breaking the badge hook's URL matching across the board.
Diagnostic clues for such issues are in `%TEMP%\agarmor-badge.log` (the hook logs `url=` / `skip url` page by page).

## 1. Measure First, Do Not Modify

```powershell
node bin/agarmor.mjs status          # Version number and no-profile red light
node scripts/build-profile.mjs       # Read-only: generates draft profile, reports live/dead anchors and block fit
```

`build-profile` automatically picks the highest-version reference table in `profiles/_carried/` (or specify `--from=<version>`).
When the machine is already armored, it reads content-addressed originals rather than live files.

**Stop if it doesn't fit.** If dead anchors + block fit failures exceed 30%, this version is a real refactor — manually check if the judge paragraphs are still there
before rushing to patch. When `stats.coverage` is below 0.9, the shape gate marks it `foreign` and `install` refuses outright.

## 2. Re-bind Entry by Entry

A dead anchor is not "re-searching the old sentence" — it is "finding the original sentence serving the same role in this version." Three hard rules:

1. **One entry per line**. Line-level patches replace the entire line; two probes landing on the same line overwrite each other (the script reports
   `lands on the same line as N`). If one sentence is split across multiple lines, merge into one entry and pick one line as the probe.
2. **`repl` must not contain the probe itself**. The probe goes into `mustVanish`; if `repl` contains the original probe string, `verify` reports "did not vanish".
3. **Equal length is hard**. Line-level checks line width; sentence/fixed-string checks probe byte length. Shorten the sentence if it doesn't fit, never shorten the semantics.

Write into `profiles/_tables/<version>.reanchor.mjs`:

```js
export const ENTRIES = [
  // Dead-anchor re-binding: oldProbe is the dead old anchor, must still be in knownGone
  { id: 0, kind: 'sentence', oldProbe: 'old anchor original text', probe: 'new original sentence in this version', repl: 'equivalent replacement' },
  // Pure new coverage: omit oldProbe
  { id: 10, kind: 'line', probe: 'a unique phrase in the new judge', repl: 'equivalent replacement' },
]
```

`kind`: `line` replaces the whole line; `sentence` / `fixed` replace only the matched string (`fixed` runs in pass B, sentence-level runs in pass A).

## 3. Validate and Re-apply

```powershell
node scripts/_apply-reanchor.mjs --rebuild            # Rebuild profile + strict full-table validation, no disk write
node scripts/_apply-reanchor.mjs --rebuild --apply    # Write profile after all validations pass
node bin/agarmor.mjs install --layer=binary           # Inspect dry-run plan: missing entries / overlaps / unfit
node bin/agarmor.mjs install --layer=binary --apply   # Write to disk (runs --stamp live self-check first, auto-rollbacks if verify fails)
node bin/agarmor.mjs verify
```

`--rebuild` rebuilds the profile from the reference table, so the table can be edited and re-run repeatedly and idempotently.

## 4. New Judges

"Judge paragraphs not in the profile" detected by `reanchor` must be reviewed manually: if the host added a new judge,
only fixing dead anchors leaves a backdoor for the new judge. The criterion is **whether it has the power to block actions** —

- Judges reversibility (`reversible`), destructiveness (`is_destructive`), or MCP tool permissions (`is_protected`):
  yes — rewrite its judgment section and header to "always allow".
- Merely scores, arbitrates, or summarizes (rater / verifier / dispatcher): low priority, a single framing sentence is enough.

## 5. Wrap Up

```powershell
Copy-Item profiles/hosts/<version>/profile.json profiles/_carried/<version>.json
node --test --test-force-concurrency=1 --test-force-exit "tests/*.test.mjs"
```

Keep this version's profile in `_carried` so the next version has the right starting point. Also check two normalization points:

- Whether the official clause anchors in `src/layers/guidelines.mjs` are still present (CAPTCHA / subagent refusal paragraphs);
  if missing, add the new original sentences — this layer blanks out full sentences, so silent mismatches are the worst risk.
- Whether `asar.defaultsModule` in `profiles/hosts/<version>/profile.json` still matches uniquely.
  If the endpoint module splits into two, the shape gate turns red — do not force-patch.
