# WP-5.2.1 verify

- **Package:** WP-5.2.1 — Pool (stdlib-sync, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ 71e2d665 (gate run here)
- **Implementing commit:** 16d5caea (`fix(sync): a pool worker that dies mid-task wakes the join and names the death` — fix round 1); pre-change base 3343b21c (16d5caea^). No commit after 16d5caea touches `src/stdlib/sync/pool.ts` or `tests/stdlib/sync/pool.test.ts`.
- **Verified:** 2027-01-01, round 031, verify lane
- **Acceptance test:** `tests/stdlib/sync/pool.test.ts` — "pool: tasks run and complete"

```
WP-5.2.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/sync/pool.test.ts -> fail (as expected) — worktree at 3343b21c with the test file from 16d5caea, `npx tsc -p tsconfig.json` exit 0, `node --test dist/tests/stdlib/sync/pool.test.js` -> exit 1, `# tests 5 / # pass 4 / # fail 1`, first failure `not ok 3 - pool: a worker that dies mid-task joins with a LockError at once` — "The input did not match the regular expression /the worker exited with code 3/" (the join hung to its timeout, ~60 s)
  after:  tests/stdlib/sync/pool.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 71e2d665

Exit 0, result line `VERIFY PASSED`, 20 `ok:` lines, no `GATE FAILED`. Checks: node >= 20
(v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the plan consistent;
docs site links; public site; HEAD authored as the owner; ledger valid; tsc --noEmit; tsc build;
node --test (2529 tests, 2521 pass, 0 fail); fleet owner check; fleet metrics; diagnostic style
+ the three catalogue sync checks; real-program token benchmark; determinism — byte-identical
rebuild `c0c9d787eda7607ef01d15431f679da2b4013f62bebb7c83b072168745fa9f34`.

## Before / after evidence

- **Before:** detached worktree at 3343b21c (16d5caea^) with `tests/stdlib/sync/pool.test.ts`
  taken from 16d5caea (the dead-worker case): `npx tsc -p tsconfig.json` -> exit 0;
  `node --test dist/tests/stdlib/sync/pool.test.js` -> exit 1, `# tests 5 / # pass 4 / # fail 1`.
  First failure: `not ok 3 - pool: a worker that dies mid-task joins with a LockError at once`
  — the input did not match the regular expression `/the worker exited with code 3/`
  (the test ran ~60 s: the join did not wake when the worker died).
- **After:** on ai/phase-4-5 @ 71e2d665, `node --test dist/tests/stdlib/sync/pool.test.js`
  -> exit 0, `# tests 5 / # pass 5 / # fail 0` (also inside the gate's node --test run).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
