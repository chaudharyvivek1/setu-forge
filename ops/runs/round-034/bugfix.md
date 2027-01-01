# bug-fix — round 034

Lane: bug-fix (`ops/lanes/bugfix.md`). Branch: `ai/phase-4-5`. Ledger of record: `ops/ledger.json`
on that branch. Scope: phases 4-5.

`python3 tools/ledger.py next --status needs-fix --limit 3` returned WP-4.5.3, WP-5.2.1 and
WP-5.2.4. All three were taken this round.

## WP-5.2.1 — Pool (stdlib-sync, phase 5) — fix round 2

- **Input:** `ops/reviews/WP-5.2.1.md` — BLOCK, 1 blocker (re-review after the round-028 BLOCK;
  fix round 1 at 16d5caea closed the in-flight task, not the queued job).
- **Finding (blocker):** `src/stdlib/sync/pool.ts:359` with `:308–316`, `:402`, `:420` — a job
  queued behind a dead worker sat out the whole timeout (400 ms at `join(400)`, 30 s by
  default) and was told it timed out. `failSlot` only ran from the main-side `worker.on("exit")`
  listener, which a caller blocked in `Atomics.wait` cannot service; `#drain` only set
  `slot.alive = false` on the dead reply and never recorded `slot.failure` or raised the done
  words of the jobs queued in the dead worker's port.
  - **Fix:** `failSlot(slot, message)` is lifted to module scope (it marks the slot dead,
    records `slot.failure` and raises + notifies every done word in `slot.inflight`); `#drain`
    now calls it on a `dead` reply, so the queued jobs wake with the death named; `join` waits
    in `JOIN_SLICE_MS` (50 ms) slices and drains the port between them, breaking as soon as
    `slot.failure` is set, so a queued job joined before anything has drained the port also
    wakes at once.
  - **Test:** `tests/stdlib/sync/pool.test.ts` — the dead-worker test now also submits a job
    queued behind the exiting one and joins both (both report "the worker exited with code 3"
    within 5 s); new test "pool: a job queued behind a dead worker joins with the death, even
    when joined first" joins the queued job before the exiting one. Before the fix: 2 of 6 fail
    (each sits out the 30 s timeout); after: 6 of 6 pass.
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (20 of 20 checks ok).
- **Verdict:** blocker fixed. Commit 5216a58d. Ledger: `WP-5.2.1 -> implemented`.

## WP-5.2.4 — Thread-count flag (stdlib-sync, phase 5) — fix round 1

- **Input:** `ops/reviews/WP-5.2.4.md` — BLOCK, 4 blockers. `ops/verifies/WP-5.2.4.md` — verified.
- **Finding 1 (blocker):** `src/stdlib/sync/threads.ts:126-128` with `src/cli.ts:1143` and
  `src/stdlib/sync/pool.ts:236` — the flag never reached the pool: `Pool.new()` defaulted to
  `defaultPoolSize()` and nothing read `activeThreadCount()`.
  - **Fix:** `src/stdlib/sync/pool.ts` imports `activeThreadCount` from `./threads.js` and
    `Pool.new(size = activeThreadCount())`; the JSDoc and the "What is not here" list updated.
- **Finding 2 (blocker):** `tests/cli/thread-flag.test.ts:57` — the "reaches the pool" assertion
  read only the module variable.
  - **Fix:** the test now calls `Pool.new()` with no argument and asserts `pool.size === n` for
    each n in 1..8 (and shuts the pool down); the `activeThreadCount()` check stays as the
    parse check.
- **Finding 3 (blocker):** `src/cli.ts:211-213` + `CHANGELOG.md:7` promised a pool size the
  code did not set.
  - **Fix:** the wiring above lands the effect; the help, the threads.ts docs and the CHANGELOG
    line now say `Pool.new()` with no size is sized to `activeThreadCount()`.
- **Finding 4 (blocker):** "physical core count" wording in the help, `threads.ts` doc comments,
  the test title and the CHANGELOG line.
  - **Fix:** "the available CPU count" / "a logical (available) CPU count" throughout
    (`src/cli.ts:213`, `:1140`; `src/stdlib/sync/threads.ts` header and JSDoc; test title
    "thread flag: no flag means the available-CPU default"; `CHANGELOG.md` WP-5.2.4 line).
- **Nits:** untouched (not blocking).
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (20 of 20 checks ok, 2539 tests,
  0 fail). Commit b7fdd56e. Ledger: `WP-5.2.4 -> implemented`.

## WP-4.5.3 — Pass to a kernel (typecheck, phase 4) — blocked

- **Input:** `ops/reviews/WP-4.5.3.md` (round 033, BLOCK, 1 blocker) and
  `ops/verifies/WP-4.5.3.md` (round 031, verified). Fix rounds 1–3 are already used (round 2 at
  738feb29, round 3 at 99ee0b31).
- **Surviving finding:** `src/typecheck/check.ts:1308` — `fieldReadType` returns the field's
  type without inspecting it, so a data field whose type is itself a `buffer[…]` /
  `buffer_view[…]` is classified as a read-only use: `fn k(w: buffer[float]) -> buffer[float] {
  w.data }` with `k(v)` is accepted with 0 diagnostics, and the borrow leaves the call.
- **Action:** three fix rounds are used (lane rule 5), so the package is `blocked`; the branch
  is kept and no code is touched. Ledger: `WP-4.5.3 -> blocked`.

## Ledger writes

- `WP-5.2.1 -> implemented` (round 034 bug-fix, fix round 2)
- `WP-5.2.4 -> implemented` (round 034 bug-fix, fix round 1)
- `WP-4.5.3 -> blocked` (3 fix rounds used, finding survives)
