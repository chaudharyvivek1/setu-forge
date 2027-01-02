# Setu Forge — phase 4-5 final report

**When:** 2027-01-02. **40 of 40 work packages merged. 60 rounds. 2,613 tests. The gate is green.**

The schedule ran roadmap phases 4 (Memory and IO) and 5 (Concurrency) — 40 work packages, 10
branches — on one shared branch `ai/phase-4-5`, driven by the 8 lane crons every 15 minutes
(research → implement → verify → review → bug-fix → integrate → docs → report).

- **Start:** 2027-01-01 08:00Z · **Finished:** 2027-01-02 02:25Z — 18 h 25 min, 13 days before the
  2027-01-15 deadline.
- **Rounds:** 3 to 62 (60 rounds); the last round that moved work was 51, and rounds 52-62
  were idle.
- **Tests:** 2,373 at the start of the schedule → **2,613** (2,603 pass, 10 skipped, 0 fail).
- **Lanes:** 38 packages merged by the lanes; **WP-4.5.3 and WP-5.2.1 were blocked after three fix
  rounds and fixed by hand** (`ops/runs/manual-fix-2027-01-02.md`). Lane crons paused on
  2027-01-02; `ops/state.json` is `complete`.

## By branch

| Branch | Packages | What shipped |
|---|---:|---|
| 4.1 std.memory | 4/4 | allocator, arena, aligned allocation, leak check |
| 4.2 std.fs | 4/4 | file handle, stat, readAt, path handling |
| 4.3 std.io | 4/4 | byte cursor, typed reads, string read, writer |
| 4.4 mmap + GGUF | 4/4 | mmap shim, GGUF header, tensor table, tensor view |
| 4.5 views and lifetimes | 4/4 | buffer view, borrow rules, pass to a kernel, copy count |
| 5.1 std.sync | 4/4 | thread spawn/join, mutex, channels, cpp + rust emit |
| 5.2 thread pool | 4/4 | pool, work-stealing deque, physical-core default, `-t` flag |
| 5.3 parallel matmul | 4/4 | row split, chunk sizing, parallel reduction, scaling page |
| 5.4 atomics | 4/4 | atomic type, orderings, backend emit, memory-model page |
| 5.5 determinism | 4/4 | fixed reduction order, one seed, repro test, guarantee page |

## What exists now

- `src/stdlib/{memory,fs,io,num,sync,rand,path}` — 23 modules; 31 stdlib test files.
- the type checker's one-way rule: a `buffer_view[T]` argument is accepted for a `buffer[T]`
  parameter only when the callee cannot let the borrow escape (WP-4.5.3).
- a fixed-size thread pool over `node:worker_threads` with a work-stealing deque, a `-t N`
  thread count, a parallel matmul and a deterministic reduction order.
- docs: `docs/guides/memory-model.md` (atomics, the pool, the buffer-view rule),
  `docs/guides/determinism.md`, `docs/benchmark/matmul-scaling.md`.

## The two packages the lanes could not finish

- **WP-4.5.3 — Pass to a kernel.** Blocker: `fieldReadType` in `src/typecheck/check.ts` accepted a
  data field whose type can carry a borrow (`w.data` of type `buffer[float]`), so a callee could
  return an owned buffer off a borrowed view with 0 diagnostics. Fixed with `isScalarFieldType`:
  only `int`, `float`, `bool`, `unit` (and `never`) are plain field reads; anything else is E4004.
- **WP-5.2.1 — Pool.** Blocker: the worker's `fail` handler read the module-level `current`, so a
  detached rejection left by a finished task failed the next task on that worker. Fixed with an
  `AsyncLocalStorage` job store: `fail` reports the job the error came from, and a job that
  already reported its result is `settled` and left alone.

Both fixes carry a regression test that fails before and passes after (kernel-view 2 of 3 → 3 of
3; pool 7 of 8 → 8 of 8).

## Incidents fixed on the way

1. **Gate red on main, rounds 3-12.** The 40 ledger entries had no plan pages, so the release
   checklist failed on `ledger-complete`. Fixed: 40 pages under
   `docs/setu-plan/07-engineering/workpackages/`, folder index 190, `gen_registry.py` accepts
   dotted ids.
2. **Document counts.** The fleet owner-check test pinned 2,210 plan pages; the 40 pages made it
   2,250 (2,231 content pages, 1,214 declared-owner). Test, master index, README and
   `ops/targets.json` updated.
3. **Ledger of record.** `main`'s ledger was a stale snapshot, so review and integrate saw no
   verified packages. Fixed: the ledger of record is `ops/ledger.json` on `ai/phase-4-5`, stated
   in every lane runbook and cron prompt.
4. **Concurrent ledger writes** (round 018) dropped a few transitions for minutes; the review lane
   re-set them. Every lane rewrites the whole ledger from its own read — the known race.

## Not done

- Phases 6-13 of the roadmap (160 packages: backends, quantisation, inference runtime, training,
  the AI stdlib, agent runtime, evaluation, release) are **not scheduled**.
- The lane crons are paused; `ops/state.json` is `complete`.

## Evidence

`ops/ledger.json` (190/190 merged) · `ops/state.json` · `ops/runs/round-003.md` …
`ops/runs/round-062.md` · `ops/reviews/WP-4.*`, `WP-5.*` (40 files) · `ops/verifies/WP-4.*`,
`WP-5.*` (40 files) · `ops/runs/manual-fix-2027-01-02.md` · `ops/ROADMAP-PHASE-4-5.md` ·
`bash tools/verify.sh` → VERIFY PASSED (2,613 tests, 2,603 pass, 10 skipped).

## Drive

Mirrored to the Setu Forge — External Store, `reports/final-report-phase-4-5.md` (file id
`1kEIkfFhlv-NHTN_sOz_-U7P-cc1Voap0`, 2027-01-02).
