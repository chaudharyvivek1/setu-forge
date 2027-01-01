# WP-5.2.1 verify

- **Package:** WP-5.2.1 — Pool (stdlib-sync, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ bd489d38 (gate run here)
- **Implementing commits:** 3343b21c (round 028); fix round 1: 16d5caea; fix round 2: 5216a58d;
  **fix round 3** (per-worker promise queue + the new test) is carried in **47961ca6**
  (`feat(numeric): Chunk sizing`, round 37), pre-fix base **8215cb18** (47961ca6^). The branch
  was force-updated between the bug-fix run and this verify run (old head 87a26d3a, where the
  fix was 2e6ab96d; that hash and the ledger note's `77b916a7` are no longer in history) — the
  tree content is identical (`git diff 87a26d3a..bd489d38` touches only `ops/ledger.json`,
  `ops/state.json` and `ops/runs/round-03[456].md` + `round-037/review.md`), and this record is
  measured against the branch of record at bd489d38. No commit after 47961ca6 touches
  `src/stdlib/sync/pool.ts` or `tests/stdlib/sync/pool.test.ts` (bd489d38 is the ledger only).
- **Verified:** 2027-01-01, round 037 (`python3 tools/cycle.py round` -> 37), verify lane —
  re-verify after the round-036 review BLOCK and the round-037 bug-fix round 3
- **Acceptance test:** `tests/stdlib/sync/pool.test.ts` — "pool: tasks run and complete" (7 cases)

```
WP-5.2.1 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/sync/pool.test.ts at 8215cb18 (47961ca6^, worktree, head test copied in)
          -> fail (as expected): npx tsc -p tsconfig.json exit 0;
          node --test dist/tests/stdlib/sync/pool.test.js exit 1,
          `# tests 7 / # pass 6 / # fail 1`;
          first failure `not ok 7 - pool: a worker serializes promise-returning tasks and each
          join returns its own value` — error: 'join AAA: expected ok, got err
          {"kind":"join-failed","code":"ELOCK","message":"join: the task did not finish within
          30000 ms"}'
  after:  tests/stdlib/sync/pool.test.ts at head bd489d38 -> pass (exit 0,
          `# tests 7 / # pass 7 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ bd489d38

Wall clock 4 m 07 s, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines, no `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the
plan consistent; docs site links; public site; HEAD authored as the owner; ledger valid;
tsc --noEmit; tsc build; node --test (2545 tests, 2537 pass, 0 fail, 8 skipped); fleet owner
check; fleet metrics; diagnostic style + the three catalogue sync checks; real-program token
benchmark; matmul scaling page (WP-5.3.4); determinism — byte-identical rebuild
`2a351e1f45fba76c44340a8a0e3c0d267e40b89b9c5190bfa469f890331af448`.
(`npm install` was not re-run: node_modules was already present in this clone.)

## Before / after evidence

- **Before:** detached worktree at 8215cb18 (47961ca6^) with the head's
  `tests/stdlib/sync/pool.test.ts` copied in. `npx tsc -p tsconfig.json` -> exit 0.
  `node --test dist/tests/stdlib/sync/pool.test.js` -> exit 1, `# tests 7 / # pass 6 / # fail 1`,
  `not ok 7 - pool: a worker serializes promise-returning tasks and each join returns its own
  value`, error `'join AAA: expected ok, got err {"kind":"join-failed","code":"ELOCK","message":
  "join: the task did not finish within 30000 ms"}'`. That is the round-036 blocker: on one
  worker the second task's job overwrote the first, so the first join lost its value and timed
  out at 30 s.
- **After:** on ai/phase-4-5 @ bd489d38, `node --test dist/tests/stdlib/sync/pool.test.js` ->
  exit 0, `# tests 7 / # pass 7 / # fail 0`: `ok 1 - pool: tasks run and complete` (the brief's
  acceptance test), `ok 2 - pool: a task that throws joins with a LockError`, `ok 3 - pool: a
  worker that dies mid-task joins with a LockError at once`, `ok 4 - pool: a job queued behind a
  dead worker joins with the death, even when joined first`, `ok 5 - pool: submit on a shut-down
  pool is a LockError Result`, `ok 6 - pool: Pool.new refuses a size that is not a positive
  integer`, `ok 7 - pool: a worker serializes promise-returning tasks and each join returns its
  own value`.
- **Files in the fix:** `src/stdlib/sync/pool.ts` (per-worker promise `queue`, `report(job,
  message)` takes the job explicitly), `tests/stdlib/sync/pool.test.ts` (+20 lines, the new
  test). No `docs/setu-plan/**` edit, no new dependency, no new E-code.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0). The brief names no CLI command.

## Scope check

- Out of scope, untouched: the deque (WP-5.2.2), cores (WP-5.2.3), the `-t` flag (WP-5.2.4),
  WP-5.1.x primitives, parallel matmul (WP-5.3.x), any plan document.

## Verdict

**verified** — gate green, fails-before / passes-after proven, the round-036 promise-task
blocker reproduced red at base and green at head, CLI runs.
