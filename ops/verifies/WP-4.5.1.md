# WP-4.5.1 verify

- **Package:** WP-4.5.1 — View type (stdlib-memory / typecheck, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head 59c5b748)
- **Implementing commit:** 8eba67d3 (fix round 1) — base c6e9b01f (8eba67d3^)
- **Verified:** 2027-01-01, round 023, verify lane

```
WP-4.5.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/view.test.ts -> fail (as expected) — `npx tsc -p tsconfig.json` -> exit 2, `tests/stdlib/memory/view.test.ts(107,3): error TS2578: Unused '@ts-expect-error' directive.` (the read-only pin does not hold: bytes() is still Uint8Array); the emitted JS ran 6/6 because the pin is a compile-time assertion
  after:  tests/stdlib/memory/view.test.ts -> pass (tsc --noEmit exit 0; exit 0, `# tests 6 / # pass 6 / # fail 0`)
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

- **Before:** clean worktree at base c6e9b01f (8eba67d3^) with
  `tests/stdlib/memory/view.test.ts` taken from 8eba67d3. `npx tsc -p tsconfig.json` -> exit 2,
  `tests/stdlib/memory/view.test.ts(107,3): error TS2578: Unused '@ts-expect-error' directive.`
  The pin (`// @ts-expect-error` on `view.bytes()[0] = 1`) is a type-level assertion, so at the
  base the test file does not typecheck — the red is at tsc, which the gate runs. The emitted JS
  still ran (`# tests 6 / # pass 6 / # fail 0`) because tsc emits past the error; that is the
  compile-time nature of this test, recorded here rather than hidden.
- **After:** on ai/phase-4-5 @ 59c5b748, `npx tsc -p tsconfig.json --noEmit` -> exit 0 (the
  `@ts-expect-error` is now a real error, `bytes()` is `Readonly<Uint8Array>`) and
  `node --test dist/tests/stdlib/memory/view.test.js` -> exit 0, `# tests 6 / # pass 6 /
  # fail 0` (the acceptance test "buffer_view: a view reads the parent's bytes" plus window,
  read-only, aliasing, past-the-end and two-views tests). Also covered by the gate's `node --test`
  and `tsc --noEmit` checks.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).

## Verdict

**verified** — gate green, fails-before (tsc TS2578) / passes-after proven, CLI runs.
