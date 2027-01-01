# WP-5.2.1 verify

- **Package:** WP-5.2.1 — Pool (stdlib-sync, phase 5)
- **Branch:** `ai/phase-4-5` (shared branch, head d7fa210d)
- **Implementing commit:** 7b014580; pre-change base 02c1ef17 (7b014580^)
- **Verified:** 2027-01-01, round 028, verify lane

```
WP-5.2.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/sync/pool.test.ts -> fail (as expected) — `npx tsc -p tsconfig.json --noEmit` -> exit 2, `tests/stdlib/sync/pool.test.ts(36,22): error TS2307: Cannot find module '../../../src/stdlib/sync/pool.js' or its corresponding type declarations.` (followed by TS18046 'pool' is of type 'unknown')
  after:  tests/stdlib/sync/pool.test.ts -> pass (exit 0, `# tests 4 / # pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ d7fa210d

Exit 0, result line `VERIFY PASSED`, 20 of 20 checks ok, no `GATE FAILED` line. Checks: node >= 20
(v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the plan consistent; docs
site links; public site; HEAD authored as the owner; ledger valid (190 entries, 0 missing, 0
invalid); tsc --noEmit; tsc build; node --test (2508 tests, 2500 pass, 0 fail, 8 skipped); fleet
owner check; fleet metrics; diagnostic style + the three catalogue sync checks; real-program token
benchmark; determinism — byte-identical rebuild
bd598a63a288c9d1d78b73b92ead4f6260400d77a276474d79be3c432d7c0af0.

## Before / after evidence

- **Before:** worktree at 02c1ef17 (7b014580^) with the head's `tests/stdlib/sync/pool.test.ts`
  copied in and no `src/stdlib/sync/pool.ts`. `npx tsc -p tsconfig.json --noEmit` -> exit 2,
  first line `tests/stdlib/sync/pool.test.ts(36,22): error TS2307: Cannot find module
  '../../../src/stdlib/sync/pool.js' or its corresponding type declarations.`, then TS18046
  `'pool' is of type 'unknown'` on the later uses. No pool module exists at the base.
- **After:** on ai/phase-4-5 @ d7fa210d, `node --test dist/tests/stdlib/sync/pool.test.js`
  -> exit 0, `# tests 4 / # pass 4 / # fail 0`: "pool: tasks run and complete" (the brief's
  acceptance test — Pool.new(4), 100 tasks, every task runs exactly once, 4 workers alive,
  shutdown stops them, a submit after shutdown is a LockError Result), "pool: a task that throws
  joins with a LockError", "pool: submit on a shut-down pool is a LockError Result", "pool:
  Pool.new refuses a size that is not a positive integer". Also covered by the gate's
  `node --test` run (2508 tests, 2500 pass, 0 fail).
- **Files:** `src/stdlib/sync/pool.ts` (new), `tests/stdlib/sync/pool.test.ts` (new),
  `CHANGELOG.md` one line. No dependency added, no new E-code, `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief (the brief names no CLI command).

## Scope check

- The pool is built on the platform worker thread primitive directly (`node:worker_threads`);
  it does not import `src/stdlib/sync/thread.ts` (WP-5.1.1) — the implement log says so and the
  file is not touched. No `src/concurrency/check.ts` and no `stringPool` reuse.
- Out of scope, untouched: the work-stealing deque (WP-5.2.2), the core-count default (WP-5.2.3),
  pool sizing from a setting (WP-5.2.4), the WP-5.1.x primitives.

## Verdict

**verified** — gate green, fails-before (tsc TS2307, no module) / passes-after proven, CLI runs.
