# bug-fix — round 032

Lane: bug-fix (`ops/lanes/bugfix.md`). Branch: `ai/phase-4-5`. Ledger of record: `ops/ledger.json`
on that branch. Scope: phases 4-5.

`python3 tools/ledger.py next --status needs-fix --limit 3` returned WP-5.1.4, WP-5.2.2 and
WP-5.2.3. All three were taken this round.

## WP-5.2.2 — Work-stealing queue (stdlib-sync, phase 5) — fix round 1

- **Input:** `ops/reviews/WP-5.2.2.md` — BLOCK, 3 blockers (re-review; the code was unchanged
  since the BLOCK). `ops/verifies/WP-5.2.2.md` — verified.
- **Finding 1 (blocker):** `src/stdlib/sync/deque.ts:194–197` — `fromShared` built the
  `Int32Array` view before checking the byte length, so a buffer of 17/18/19/21 bytes threw a
  `RangeError` instead of returning the `invalid` LockError Result the module promises.
  - **Fix:** reject `buffer.byteLength % 4 !== 0` before the view is made.
  - **Test:** the fromShared test now loops over 8, 17, 18, 19 and 21 bytes.
- **Finding 2 (blocker):** `src/stdlib/sync/deque.ts:230` with `:162`, `:42–43`, `:209–211` —
  head and tail are `Int32Array` words that wrap at 2^31; a wrapped tail made `tail - head`
  negative, the full check inverted and a push aliased a live ring slot (tasks lost and
  duplicated); the doc's "monotonic, never wrapped" was false.
  - **Fix:** `((tail - head) >>> 0)` in `push` and in the `length` getter; the layout doc now
    says the counters are int32 words that wrap and that differences are read unsigned.
  - **Test:** new "deque: the head and tail counters wrap as int32 without losing a task" —
    head = tail = 2^31 − 3, four pushes, the fifth refused `full`, then steal/steal/steal/pop
    give 10, 20, 30, 40 and the deque is empty.
- **Finding 3 (blocker):** `src/stdlib/sync/deque.ts:124–126` with `:171–175`, `:180` —
  `new(2**31)` and `new(2**32)` passed `isPowerOfTwo` and then threw `RangeError: Array buffer
  allocation failed` from the allocation.
  - **Fix:** new `MAX_DEQUE_CAPACITY = 1 << 20`; a capacity above it is an `invalid` Result in
    `new` and in `fromShared`.
  - **Test:** `2 ** 21`, `2 ** 31`, `2 ** 32` added to the bad-capacity list.
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (20 of 20 checks ok).
- **Verdict:** all three blockers fixed; the review's nits are untouched (not blocking). Ledger:
  `WP-5.2.2 -> implemented` (fix round 1).

## WP-5.2.3 — Physical core default (stdlib-sync, phase 5) — fix round 1

- **Input:** `ops/reviews/WP-5.2.3.md` — BLOCK, 3 blockers. `ops/verifies/WP-5.2.3.md` — verified.
- **Finding 1 (blocker):** `src/stdlib/sync/cores.ts:98` (with `:16`, `:94–97`, header `:22–32`) —
  `physicalCoreCount()` is named and documented as the host's physical core count but returns
  `os.availableParallelism()`, a logical CPU count the module's own header says is logical.
  - **Fix:** renamed to `availableCoreCount()` (used only inside `cores.ts` and its test); the
    JSDoc and the header line say "logical CPUs, affinity- and container-quota aware", and the
    header states why the name is not `physicalCoreCount`.
  - **Test:** the test's import and calls renamed with it.
- **Finding 2 (blocker):** `CHANGELOG.md:8` — the WP-5.2.3 line claimed "the machine's physical
  core count (4 on the reference laptop, not its 8 logical CPUs) … via
  `os.availableParallelism()`", which contradicts the code.
  - **Fix:** "the number of CPUs the process may run on (a logical CPU count, container-quota
    and affinity aware — 4 on the reference laptop)"; "not its 8 logical CPUs" dropped.
- **Finding 3 (blocker):** `tests/stdlib/sync/cores.test.ts:58–59` — the assertion
  `assert.notEqual(size, LOGICAL_CPUS)` proved nothing (both values come from the stub).
  - **Fix:** the "not 8 logical CPUs" claim is dropped from the test title, its comments and the
    assertion, and the file header now states the gap: the stub feeds `defaultPoolSize`, so the
    test proves the rule and the default, not which host call the default reads. Test titles
    now say "host core count".
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (20 of 20 checks ok, 2530 tests,
  0 fail).
- **Verdict:** all three blockers fixed; nits untouched. Ledger: `WP-5.2.3 -> implemented`
  (fix round 1).

## WP-5.1.4 — Backend emit (stdlib-sync, phase 5) — no code change (fix round 1 already at head)

- **Input:** `ops/reviews/WP-5.1.4.md` — BLOCK, 2 blockers. `ops/verifies/WP-5.1.4.md` —
  verified (round 027).
- **What was found:** both blockers were already fixed on this branch by commit `db286072`
  (round 028 bug-fix, fix round 1: C++ `Channel` capacity 0 is now the rendezvous through the
  `handoff_` slot; `rustRuntimeSource` / `cppRuntimeSource` take `{ concurrency: true }` and the
  `runtime: "none"` emit path names the source in the emitted file). That round set WP-5.1.4
  `implemented` (commit `11b9e7f8`). The `needs-fix` status now in the ledger was written by
  `2a165072`, an implement-lane commit for WP-5.2.4 that rewrote `ops/ledger.json` from a stale
  read — the same stale-ledger race the WP-5.2.2 review describes. No line of the package
  changed after `db286072` and no re-review was written after the fix.
- **Re-checked at head `51cf8f93`:** `emitRustModule(hir, { runtime: "none" })` and
  `emitCppModule(hir, { runtime: "none" })` on `tests/fixtures/sync-threads/01-counter.setu`
  emit 0 diagnostics, name the concurrency runtime source, and call no helper that
  `rustRuntimeSource({ concurrency: true })` / `cppRuntimeSource({ concurrency: true })` does
  not define; the C++ shim's capacity-0 send/recv pair through `handoff_`.
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (20 of 20 checks ok, 2534 tests,
  0 fail).
- **Verdict:** no code change this round. Ledger: `WP-5.1.4 -> implemented` again (the
  round-028 fix stands), back to verify.
