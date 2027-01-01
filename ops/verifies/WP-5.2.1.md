# WP-5.2.1 verify

- **Package:** WP-5.2.1 — Pool (stdlib-sync, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ 8fb16647 (gate run here)
- **Implementing commit:** 3343b21c (round 028); fix round 1: 16d5caea (verified round 031);
  fix round 2: 5216a58d (`fix(sync): a job queued behind a dead pool worker joins with the death,
  not the timeout`), pre-fix base e227ab30 (5216a58d^). No commit after 5216a58d touches
  `src/stdlib/sync/pool.ts` or `tests/stdlib/sync/pool.test.ts` (8fb16647 is the ledger only).
- **Verified:** 2027-01-01, round 034 (second verify pass), verify lane — re-verify after the
  round-033 review BLOCK
- **Acceptance test:** `tests/stdlib/sync/pool.test.ts` — "pool: tasks run and complete"

```
WP-5.2.1 verify
  gate: bash tools/verify.sh -> exit 0 (21 of 21 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/sync/pool.test.ts at e227ab30 (5216a58d^) with the head's test file
          -> fail (as expected): npx tsc -p tsconfig.json exit 0;
          node --test dist/tests/stdlib/sync/pool.test.js exit 1,
          `# tests 6 / # pass 4 / # fail 2`;
          first failure `not ok 3 - pool: a worker that dies mid-task joins with a LockError at
          once` — the input did not match the regular expression /the worker exited with code 3/,
          actual 'join: the task did not finish within 30000 ms' (30 058 ms);
          second `not ok 4 - pool: a job queued behind a dead worker joins with the death, even
          when joined first` — same mismatch, 30 028 ms
  after:  tests/stdlib/sync/pool.test.ts at head 8fb16647 -> pass (exit 0,
          `# tests 6 / # pass 6 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 8fb16647

Exit 0, result line `VERIFY PASSED`, 21 `ok:` lines, no `GATE FAILED`. Checks: node >= 20
(v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the plan consistent;
docs site links; public site; HEAD authored as the owner; ledger valid; tsc --noEmit; tsc build;
node --test (2539 tests, 2531 pass, 0 fail, 8 skipped); fleet owner check; fleet metrics;
diagnostic style + the three catalogue sync checks; real-program token benchmark; determinism —
byte-identical rebuild `2e0a728ce5caaa54c3e1917f37a550566e4caedc9a78da01d5946756aa3b2e3c`.

## Before / after evidence

- **Before:** detached worktree at e227ab30 (5216a58d^) with
  `tests/stdlib/sync/pool.test.ts` taken from 5216a58d. `npx tsc -p tsconfig.json` -> exit 0;
  `node --test dist/tests/stdlib/sync/pool.test.js` -> exit 1,
  `# tests 6 / # pass 4 / # fail 2`.
  - `not ok 3 - pool: a worker that dies mid-task joins with a LockError at once` (30 058 ms) —
    the queued job's join sat out its 30 s timeout: actual
    `'join: the task did not finish within 30000 ms'`, expected `/the worker exited with code 3/`.
  - `not ok 4 - pool: a job queued behind a dead worker joins with the death, even when joined
    first` (30 028 ms) — same mismatch.
  This is the round-033 review's blocker reproduced: a job queued behind a dead worker parks the
  caller for the full timeout and is misdiagnosed as a timeout.
- **After:** on ai/phase-4-5 @ 8fb16647, `node --test dist/tests/stdlib/sync/pool.test.js`
  -> exit 0, `# tests 6 / # pass 6 / # fail 0` (also inside the gate's node --test run):
  `ok 1 - pool: tasks run and complete` (the brief's acceptance test: size-4 pool, 100 tasks,
  4 workers alive, shutdown stops them, submit after shutdown is a LockError Result),
  `ok 2 - pool: a task that throws joins with a LockError`, `ok 3 - pool: a worker that dies
  mid-task joins with a LockError at once`, `ok 4 - pool: a job queued behind a dead worker joins
  with the death, even when joined first`, `ok 5 - pool: submit on a shut-down pool is a LockError
  Result`, `ok 6 - pool: Pool.new refuses a size that is not a positive integer`.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0). The brief names no CLI command.

## Verdict

**verified** — gate green, fails-before / passes-after proven, the round-033 queued-job blocker
reproduced red at base and green at head, CLI runs.
