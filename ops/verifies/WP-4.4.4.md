# WP-4.4.4 verify

- **Package:** WP-4.4.4 — Tensor view (stdlib-io, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head e3138b45)
- **Implementing commit:** 9b931731 (base 73ab363d)
- **Verified:** 2027-01-01, round 016, verify lane

```
WP-4.4.4 verify
  gate: bash tools/verify.sh -> exit 0 (17 of 17 checks ok)
  before: tests/stdlib/io/tensor-view.test.ts -> fail (as expected) — tsc: `error TS2305: Module '.../io/gguf.js' has no exported member 'tensorView'`; `node --test dist/tests/stdlib/io/tensor-view.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `not ok 1` (SyntaxError: does not provide an export named 'tensorView')
  after:  tests/stdlib/io/tensor-view.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ e3138b45

All 17 checks ok, result line `VERIFY PASSED`, exit 0. Checks: node >= 20 (v20.20.2);
registry in sync; docs/setu-plan consistent; docs outside the plan consistent; docs site links;
public site; HEAD authored as the owner; ledger valid (150 entries); tsc --noEmit; tsc build;
node --test (2436 tests, 2430 pass, 6 skipped, 0 fail); fleet owner check; fleet metrics;
diagnostic style + the three catalogue sync checks; real-program token benchmark;
determinism — byte-identical rebuild
09b479a1cb764bba6d1b6e7f137a850e15937091cf46b2b3851af5eb44104367.

## Before / after evidence

- **Before:** clean worktree at base 73ab363d with `tests/stdlib/io/tensor-view.test.ts` copied from
  9b931731; `npx tsc --noEmit` -> `error TS2305: Module '.../io/gguf.js' has no exported member
  'tensorView'`; `node --test dist/tests/stdlib/io/tensor-view.test.js` -> exit 1, `# tests 1 /
  # pass 0 / # fail 1`, first failure `not ok 1` (SyntaxError: the module does not provide an
  export named 'tensorView').
- **After:** on ai/phase-4-5 @ e3138b45, `node --test dist/tests/stdlib/io/tensor-view.test.js` ->
  exit 0, `# tests 5 / # pass 5 / # fail 0` — the acceptance test "tensor view: a weight read
  matches the reference value" plus the past-the-end IoError, unread-type, F16 and aliasing cases.
  Also covered by the gate's `node --test` run (2436 tests, 2430 pass, 0 fail).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- Files changed by 9b931731: `src/stdlib/io/gguf.ts`, `tests/stdlib/io/tensor-view.test.ts`,
  `CHANGELOG.md` (one line). No `docs/setu-plan/**` file touched.
- `tensorView(bytes, entry)` reads through the existing tensor table (WP-4.4.3) — no second parse
  of the table; out-of-range offset/length, unread type and bad offset return IoError Results.

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
