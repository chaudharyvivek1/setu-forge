# WP-5.3.3 verify

- **Package:** WP-5.3.3 — Parallel reduction (numeric, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ a3a357c4 (gate run here)
- **Implementing commit:** 760850c9 (`feat(numeric): std.num parallel reduction`); pre-change
  base b82bcf5e (760850c9^)
- **Verified:** 2027-01-01, round 034, verify lane
- **Acceptance test:** `tests/stdlib/num/reduce.test.ts` — "parallel reduction: parity within
  1e-5" (4 cases)

```
WP-5.3.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/num/reduce.test.ts at b82bcf5e (760850c9^, worktree, head test copied in)
          -> fail (as expected): npx tsc -p tsconfig.json exit 2, first
          `tests/stdlib/num/reduce.test.ts(36,66): error TS2307: Cannot find module
          '../../../src/stdlib/num/reduce.js' or its corresponding type declarations.`;
          node --test exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
          '/scratch/work/wt-533/dist/src/stdlib/num/reduce.js'`, `# tests 1 / # pass 0 / # fail 1`
  after:  tests/stdlib/num/reduce.test.ts at head a3a357c4 -> pass (exit 0,
          `# tests 4 / # pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ a3a357c4

Wall clock 4 m 01 s, exit 0, result line `VERIFY PASSED`, 20 `ok:` lines, no `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the
plan consistent; docs site links; public site; HEAD authored as the owner; ledger valid;
tsc --noEmit; tsc build; node --test (2538 tests, 2530 pass, 0 fail, 8 skipped); fleet owner
check; fleet metrics; diagnostic style + the three catalogue sync checks; real-program token
benchmark; determinism — byte-identical rebuild
d9f9f9504d5a73d89480bb50239ea600552fd11c3d9a185dab98ff724edb739e.

## Before / after evidence

- **Before:** detached worktree at b82bcf5e (760850c9^) with the head's
  `tests/stdlib/num/reduce.test.ts` copied in: `npx tsc -p tsconfig.json` -> exit 2,
  `tests/stdlib/num/reduce.test.ts(36,66): error TS2307: Cannot find module
  '../../../src/stdlib/num/reduce.js' or its corresponding type declarations.`;
  `node --test dist/tests/stdlib/num/reduce.test.js` -> exit 1,
  `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../dist/src/stdlib/num/reduce.js'`.
- **After:** on ai/phase-4-5 @ a3a357c4, `node --test dist/tests/stdlib/num/reduce.test.js` ->
  exit 0, `# tests 4 / # pass 4 / # fail 0`: "parallel reduction: parity within 1e-5" (the
  brief's acceptance test), "parallel reduction: the same input twice gives the same result",
  "parallel reduction: empty and 1-element vectors, more workers than rows", "parallel
  reduction: a bad argument is an invalid LockError Result, never a throw".
- **Files:** `src/stdlib/num/reduce.ts`, `tests/stdlib/num/reduce.test.ts`, `CHANGELOG.md` one
  line; `src/stdlib/num/matmul.ts` and `chunk.ts` not edited; `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- The brief names no CLI command.

## Scope check

- Out of scope, untouched: row-split matmul (WP-5.3.1), chunk sizing (WP-5.3.2), the benchmark
  page (WP-5.3.4), the pool and deque (WP-5.2.x), the WP-5.1.x primitives, any plan document.

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
