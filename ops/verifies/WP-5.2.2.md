# WP-5.2.2 verify

- **Package:** WP-5.2.2 — Work-stealing queue (stdlib-sync, phase 5)
- **Branch:** `ai/phase-4-5` (shared branch), head 2454e5f6
- **Implementing commits:** eb29401c (feat), fix round 1: 0296d79c, 11ffe2c0, 97158a9a;
  pre-fix base 71e2d665 (0296d79c^)
- **Verified:** 2027-01-01, round 031, verify lane (re-verify after fix round 1)

```
WP-5.2.2 verify
  gate: bash tools/verify.sh -> exit 0 (21 of 21 checks ok)
  before: tests/stdlib/sync/deque.test.ts -> fail (as expected) — npx tsc exit 0, node --test exit 1,
          `# tests 5 / # pass 2 / # fail 3`; first failure `not ok 3 - deque: a full deque and a bad
          capacity are LockError Results` — `capacity 2097152 should be refused` (`'ok' !== 'err'`)
  after:  tests/stdlib/sync/deque.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 2454e5f6

Exit 0, result line `VERIFY PASSED`, 21 of 21 checks ok, no `GATE FAILED` line. Checks: node >= 20
(v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the plan consistent; docs
site links; public site; HEAD authored as the owner; ledger valid; tsc --noEmit; tsc build;
node --test (2530 tests, 2522 pass, 0 fail, 8 skipped); fleet owner check; fleet metrics;
diagnostic style + the three catalogue sync checks; real-program token benchmark; determinism —
byte-identical rebuild 6315675432aa0328102fdc7af513c6b42c881650681b686d8f79257d991a7d01.

## Before / after evidence (fix round 1)

- **Before:** worktree at 71e2d665 (0296d79c^) with the head's `tests/stdlib/sync/deque.test.ts`
  copied in. `npx tsc -p tsconfig.json` -> exit 0; `node --test
  dist/tests/stdlib/sync/deque.test.js` -> exit 1, `# tests 5 / # pass 2 / # fail 3`:
  - `not ok 3 - deque: a full deque and a bad capacity are LockError Results` —
    `capacity 2097152 should be refused` / `'ok' !== 'err'` (capacity not bounded at 2^20);
  - `not ok 4 - deque: the head and tail counters wrap as int32 without losing a task` —
    `the wrap does not make a full deque look empty` / `-4294967292 !== 4`;
  - `not ok 5 - deque: fromShared re-attaches the same deque in another thread` — RangeError
    `byte length of Int32Array should be a multiple of 4` from `WorkStealingDeque.fromShared`.
- **After:** on ai/phase-4-5 @ 2454e5f6, `node --test dist/tests/stdlib/sync/deque.test.js`
  -> exit 0, `# tests 5 / # pass 5 / # fail 0`: "work stealing: uneven tasks finish in balanced
  time" (the brief's acceptance test — 4 workers each own a deque, worker 0 gets 1000 long tasks,
  workers 1-3 one short task each; they steal; every task ran exactly once and each worker's
  count is within BALANCE_FACTOR = 2 of the mean), "deque: push and pop are the owner's end,
  steal is the other end", "deque: a full deque and a bad capacity are LockError Results",
  "deque: the head and tail counters wrap as int32 without losing a task", "deque: fromShared
  re-attaches the same deque in another thread". Also covered by the gate's `node --test` run
  (2530 tests, 2522 pass, 0 fail — 5 more than the 2525/2517 of the previous round).
- **Files:** `src/stdlib/sync/deque.ts`, `tests/stdlib/sync/deque.test.ts`, `CHANGELOG.md` one
  line; the three fix commits touch only those two source/test files. `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- The brief names no CLI command.

## Scope check

- The module imports only a `Result` type; it does not reuse `src/concurrency/check.ts` and no
  `stringPool` from `src/backend/wasm/emit.ts`.
- Out of scope, untouched: the pool and `submit`/`shutdown` (WP-5.2.1), the physical-core default
  (WP-5.2.3), the sizing setting (WP-5.2.4), the WP-5.1.x primitives, the concurrency checker,
  parallel matmul (WP-5.3.x), any plan document.

## Verdict

**verified** — gate green, fails-before / passes-after proven for all three fix-round tests,
CLI runs.
