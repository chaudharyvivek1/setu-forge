# WP-5.3.2 verify

- **Package:** WP-5.3.2 — Chunk sizing (numeric, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ a3a357c4 (gate run here)
- **Implementing commit:** 347b477f (`feat(numeric): std.num chunk sizing`); pre-change base
  2454e5f6 (347b477f^)
- **Verified:** 2027-01-01, round 034, verify lane
- **Acceptance test:** `tests/stdlib/num/chunk.test.ts` — "chunk sizing: no worker starves on a
  512-row matmul" (4 cases)

```
WP-5.3.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/num/chunk.test.ts at 2454e5f6 (347b477f^, worktree, head test copied in)
          -> fail (as expected): npx tsc -p tsconfig.json exit 2, 17 errors, first
          `tests/stdlib/num/chunk.test.ts(31,38): error TS2307: Cannot find module
          '../../../src/stdlib/num/chunk.js' or its corresponding type declarations.`;
          node --test exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
          '/scratch/work/wt-532/dist/src/stdlib/num/chunk.js'`, `# tests 1 / # pass 0 / # fail 1`
  after:  tests/stdlib/num/chunk.test.ts at head a3a357c4 -> pass (exit 0,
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

- **Before:** detached worktree at 2454e5f6 (347b477f^) with the head's
  `tests/stdlib/num/chunk.test.ts` copied in: `npx tsc -p tsconfig.json` -> exit 2,
  `tests/stdlib/num/chunk.test.ts(31,38): error TS2307: Cannot find module
  '../../../src/stdlib/num/chunk.js' or its corresponding type declarations.` (17 errors, the rest
  cascading from that one); `node --test dist/tests/stdlib/num/chunk.test.js` -> exit 1,
  `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../dist/src/stdlib/num/chunk.js'`.
- **After:** on ai/phase-4-5 @ a3a357c4, `node --test dist/tests/stdlib/num/chunk.test.js` ->
  exit 0, `# tests 4 / # pass 4 / # fail 0`: "chunk sizing: no worker starves on a 512-row
  matmul" (the brief's acceptance test), "chunk sizing: fewer rows than workers is one row per
  chunk, never empty", "chunk sizing: 0 rows yields no chunks and a computed chunk is never 0",
  "chunk sizing: a bad argument is an invalid LockError Result, never a throw".
- **Files:** `src/stdlib/num/chunk.ts`, `tests/stdlib/num/chunk.test.ts`, `CHANGELOG.md` one
  line; `src/stdlib/num/matmul.ts` (WP-5.3.1) not edited; `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- The brief names no CLI command.

## Scope check

- Out of scope, untouched: row-split matmul (WP-5.3.1), parallel reduction (WP-5.3.3), the
  benchmark page (WP-5.3.4), the pool and deque (WP-5.2.x), the WP-5.1.x primitives, any plan
  document.

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
