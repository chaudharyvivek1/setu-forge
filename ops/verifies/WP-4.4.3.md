# WP-4.4.3 verify

- **Package:** WP-4.4.3 — Tensor table (stdlib-io, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head 59c5b748)
- **Implementing commit:** 6c0a462a (fix round 1) — base 0116173a (6c0a462a^)
- **Verified:** 2027-01-01, round 023, verify lane

```
WP-4.4.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/tensor-table.test.ts -> fail (as expected) — `node --test dist/tests/stdlib/io/tensor-table.test.js` -> exit 1, `# tests 5 / # pass 4 / # fail 1`, first failure `not ok 5 - tensor table: a metadata array of arrays is an invalid Result, never a throw` (RangeError: Maximum call stack size exceeded)
  after:  tests/stdlib/io/tensor-table.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 59c5b748

Exit 0, result line `VERIFY PASSED`, 20 of 20 checks ok, 0 `GATE FAILED` lines. node >= 20
(v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the plan consistent; docs
site links; public site; HEAD authored as the owner; ledger valid (150 entries); tsc --noEmit;
tsc build; node --test (2453 tests, 2447 pass, 0 fail); fleet owner check; fleet metrics;
diagnostic style + the three catalogue sync checks; real-program token benchmark; determinism —
byte-identical rebuild 8d0d401741d6a35ef650f54d28b0d0646f859f67ec82a1674da385789a28b0d0.

## Before / after evidence

- **Before:** clean worktree at base 0116173a (6c0a462a^) with
  `tests/stdlib/io/tensor-table.test.ts` taken from 6c0a462a. `npx tsc -p tsconfig.json` ->
  exit 0 (builds); `node --test dist/tests/stdlib/io/tensor-table.test.js` -> exit 1,
  `# tests 5 / # pass 4 / # fail 1`. First failure: `not ok 5 - tensor table: a metadata array
  of arrays is an invalid Result, never a throw` — `parseTensorTable must not throw`,
  `RangeError: Maximum call stack size exceeded` (stack repeats
  `skipMetadataValue (gguf.js:237:33)`).
- **After:** on ai/phase-4-5 @ 59c5b748, `node --test dist/tests/stdlib/io/tensor-table.test.js`
  -> exit 0, `# tests 5 / # pass 5 / # fail 0` (the acceptance test "tensor table: count and
  names match the reference" plus past-the-end, cut-short, empty-table and nested-array tests).
  Also covered by the gate's `node --test` run.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
