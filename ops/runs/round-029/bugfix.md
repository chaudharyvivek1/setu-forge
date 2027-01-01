# bug-fix — round 029

Lane: bug-fix (`ops/lanes/bugfix.md`). Branch: `ai/phase-4-5`. Ledger of record: `ops/ledger.json`
on that branch. Input: `python3 tools/ledger.py next --status needs-fix --limit 3` — WP-4.5.3,
WP-5.1.4, WP-5.2.1. Two packages fixed this round; WP-5.1.4 was not reached (the lane's `--limit 3`
is a cap, and each package took its own build and gate run).

## WP-4.5.3 — Pass to a kernel (typecheck, phase 4) — fix round 3

- **Input:** `ops/reviews/WP-4.5.3.md` — BLOCK, 1 blocker in two shapes of the same gate
  (`viewArgumentAllowed`). `ops/verifies/WP-4.5.3.md` — verified.
- **Findings:**
  1. [blocker] `src/typecheck/check.ts:1873` — a member of the parameter used as a **value**
     (`let f = w.leak; f()`) was counted as a read, so the callee looked read-only and the
     borrow left the call.
  2. [blocker] `src/typecheck/check.ts:1866–1875` — a **lambda** in the callee body that
     captures the parameter was walked as an ordinary node, so `fn() { w.size }` was a read
     and the closure held the view after the call returned.
- **Fix (`src/typecheck/check.ts`):**
  - `escapesByName` takes an `isFieldRead` predicate; `viewArgumentAllowed` supplies it from
    the parameter's annotation type (`typeFromAst`) and the checker's struct table. A `member`
    on the parameter is a read only when every step of the chain is a data field of the struct
    its base has as its type and no step names a method (`fieldReadType` / `isFieldRead`).
  - A `lambda` (or nested `fnDecl`) that names the parameter is an escape (`namesIdent`).
- **Tests added** (`tests/stdlib/memory/kernel-view.test.ts`, escape test, 2 new cases): the
  method value (`let f = w.leak; f()`) -> E4004 and the capturing lambda (`fn() { w.size }`)
  -> E4004; the read-only callee (`w.size`) is still accepted.
- **Probes at head:** the review's two counterexamples now report `E4004: Found
  buffer_view[float], expected buffer[float].` at the call `k(v)` (both were `ok, 0
  diagnostics` before).
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (20 of 20 checks ok).
- **Verdict:** both blocker shapes fixed; nits untouched (not blocking). Ledger:
  `WP-4.5.3 -> implemented` (fix round 3 — the third and last round).

## WP-5.2.1 — Pool (stdlib-sync, phase 5) — fix round 1

- **Input:** `ops/reviews/WP-5.2.1.md` — BLOCK, 1 blocker. `ops/verifies/WP-5.2.1.md` — verified.
- **Finding (blocker):** `src/stdlib/sync/pool.ts:285–290` with `:380` — a worker that died
  mid-task left `join()` parked in `Atomics.wait` for the whole timeout and then reported a
  timeout instead of the death; the main-side `error`/`exit` listeners only set
  `slot.alive = false` and could not run while the main thread was blocked.
- **Fix (`src/stdlib/sync/pool.ts`):**
  - the worker installs `process.on("exit", …)` and reports its own death through the port as a
    `done` reply marked `dead`, so the joiner wakes at once;
  - `Slot` keeps `inflight` (the done words of the tasks it holds) and `failure`; both listeners
    go through `failSlot`, which marks the slot dead, records the message and stores + notifies
    every in-flight done word;
  - `join` prefers `slot.failure` over the timeout text; `#drain` marks the slot dead on a
    `dead` reply, so the next `submit` is a LockError Result instead of a wait on a dead worker.
- **Tests added** (`tests/stdlib/sync/pool.test.ts`, 4 -> 5): "pool: a worker that dies mid-task
  joins with a LockError at once" — `process.exit(3)` task, `join(30000)` returns `join-failed`
  "the worker exited with code 3" in well under the timeout, `workersAlive` 0, and the next
  submit is an err Result.
- **Probe at head:** `Pool.new(1)`, a task calling `process.exit(3)`, `join(400)` -> err in
  16 ms with "join-failed: the worker exited with code 3" (was: 401 ms and "the task did not
  finish within 400 ms", `workersAlive` 1); the next submit is an err Result (was: a second
  400 ms timeout).
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (20 of 20 checks ok, 2525 tests,
  2517 pass, 0 fail).
- **Verdict:** blocker fixed; nits untouched (not blocking). Ledger:
  `WP-5.2.1 -> implemented` (fix round 1).

## Not reached

- WP-5.1.4 (Backend emit) — fix round 2, still `needs-fix`, next round's first package.
- WP-5.2.2, WP-5.2.3 — `needs-fix`, untouched.
