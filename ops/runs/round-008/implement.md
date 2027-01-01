# implement — round 008

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch).

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-4.1.1 and
WP-4.1.2 — `in-progress` since round 5 with their code already on the branch and the gate red on
the same pre-existing failure, so their code was not touched. As in round 7 the next two
`briefed` packages were taken: WP-4.1.4 and WP-4.2.1 (round 8 research briefs), both medium/low
risk (risk tier in the ledger note, not one of the high-risk 4.4 / 4.5 / 5.1 / 5.2 / 5.3), so
two packages in one run. WP-4.2.2 (briefed, low) is left for the next run.

## WP-4.1.4 — Leak check in tests

- status: `briefed` -> `in-progress` (gate red, see below)
- commit: `d8b69cd5` on `ai/phase-4-5`
- files: `src/stdlib/memory/allocator.ts` (edit — `assertNoLeaks`, doc section), 
  `tests/stdlib/memory/leak.test.ts` (new, 3 tests), `CHANGELOG.md` (one line)
- test: `tests/stdlib/memory/leak.test.ts` — "leak check: zero live allocations at test end"
  (+ "leak check: the message names the count and the bytes", "leak check: a realloc holds one
  block and a reset arena holds none")
- failing-first evidence: `npx tsc -p tsconfig.json --noEmit` before the helper existed —
  `tests/stdlib/memory/leak.test.ts(27,10): error TS2305: Module
  '"../../../src/stdlib/memory/allocator.js"' has no exported member 'assertNoLeaks'`.
  After: 3/3 pass; 17/17 in `tests/stdlib/memory/`.
- what it is: `assertNoLeaks(allocator, label?)` in `src/stdlib/memory/allocator.ts` — the check
  a test body calls at its end. It returns when `liveAllocations` is 0 and throws
  `leak check: 1 live allocation at the end of <label> (24 bytes)` (or "N live allocations")
  otherwise; the count and the bytes are the allocator's own, so two allocators in one test do
  not mask each other. The test allocates and frees 1,000 buffers from `createAllocator()`
  (`liveAllocations` 0, `liveBytes` 0, the check passes), a second body frees all but one and
  fails with "1 live allocation", and an arena that allocs then `reset()`s reads `Arena.live === 0`.
- answers to the brief's open questions (no plan page describes a leak check; recorded for
  review): the package is the helper plus the test — the counters were already on the allocator
  from WP-4.1.1, so no new counter; the helper lives in `src/stdlib/memory/allocator.ts` (a file
  the brief names) and not in a new module; the count is per instance, not process-wide, so a
  parallel test file cannot leak into this one; the arena is checked by its own `Arena.live`
  after `reset()`; "Metric: Checks 1" is not defined by any plan page and is not counted here.

## WP-4.2.1 — File handle

- status: `briefed` -> `in-progress` (gate red, see below)
- commit: `d9950d11` on `ai/phase-4-5`
- files: `src/stdlib/fs/file.ts` (new), `tests/stdlib/fs/file-handle.test.ts` (new, 4 tests),
  `CHANGELOG.md` (one line)
- test: `tests/stdlib/fs/file-handle.test.ts` — "file handle: a file opens and closes"
  (+ "file handle: a missing path is an IoError Result, not a throw", "file handle: the mode is
  checked", "file handle: the handle reports whether it is open")
- failing-first evidence: `npx tsc -p tsconfig.json --noEmit` before the module existed —
  `tests/stdlib/fs/file-handle.test.ts(30,22): error TS2307: Cannot find module
  '../../../src/stdlib/fs/file.js' or its corresponding type declarations`. After: 4/4 pass;
  11/11 in `tests/stdlib/fs/`.
- what it is: `open(path, mode)` in `src/stdlib/fs/file.ts` returns
  `Result<FileHandle, IoError>` reusing the `Result`/`IoError` shapes of `read-at.ts`
  (WP-4.2.3). A `FileHandle` carries `path`, `mode`, `closed` and `close()`. `close()` closes
  the descriptor once and is ok; a second close is an `invalid` IoError (EINVAL), never a throw.
  Modes are the three fs.md Key API names — "r" (read), "w" (create or empty), "a" (append);
  any other string is an `invalid` IoError. A missing path is `not-found` (ENOENT); a directory
  opened for writing is `io` (EISDIR) with its errno.
- answers to the brief's open questions: the handle is a new type in std.fs
  (`src/stdlib/fs/file.ts`), not the io.md reader/writer layer of branch 4.3; the mode strings
  are "r", "w", "a" (fs.md lists none); the handle is backed by `node:fs`'s `openSync` fd and
  `closeSync` — the same calls `read-at.ts` uses; the sandbox-root check is skipped the same way
  `read_at` skips it (the path layer / fs capability owns it); the dependency on 4.1 is not a
  hard block for this call — it takes no allocator.

## Gate

`bash tools/verify.sh` exits 1 on the branch, with exactly one failing test — the same
pre-existing failure as rounds 3, 5, 6 and 7, not caused by this run's packages:

```
not ok 1481 - release: the checklist reads the repository's own release facts
  tests/release/checklist.test.ts
  release checklist 0.0.4: FAIL (1 of 7)
  FAIL ledger-complete — 40 in the ledger that the index does not list (WP-4.1.1 ... WP-5.5.4)
```

`# tests 2408 / # pass 2401 / # fail 1` (the 7 new tests pass; 2401 -> 2408), `tsc --noEmit`,
the build, the determinism rebuild and every docs check pass.

Why it cannot be fixed here: `ops/ledger.json` holds 190 entries (the 40 phase 4-5 packages among
them) while `ops/workpackages.json` — generated by `tools/gen_registry.py` from
`docs/setu-plan/07-engineering/workpackages/` — holds 150. The phase 4-5 packages have no plan
page, and `docs/setu-plan/**` must not be edited; changing the generator or the WP-109 check is
not an implement lane's call. Per the lane rule WP-4.1.4 and WP-4.2.1 stay `in-progress` with the
failure in the ledger note; WP-4.1.1, WP-4.1.2, WP-4.1.3, WP-4.2.3, WP-4.2.4, WP-4.3.1 and
WP-4.3.2 stay `in-progress` for the same reason. When the index defect is fixed, all nine can go
straight to `implemented`. Nothing in this run's briefs names a file that could fix it.

## Handoff payload

- files changed: `src/stdlib/memory/allocator.ts`, `tests/stdlib/memory/leak.test.ts`,
  `src/stdlib/fs/file.ts`, `tests/stdlib/fs/file-handle.test.ts`, `CHANGELOG.md`
- test evidence: before — TS2305 (WP-4.1.4) and TS2307 (WP-4.2.1); after — 3/3 in
  `tests/stdlib/memory/leak.test.ts`, 4/4 in `tests/stdlib/fs/file-handle.test.ts`, full suite
  2401/2408 with the one pre-existing failure
- open question: the pre-existing `ledger-complete` failure (above); no other.
