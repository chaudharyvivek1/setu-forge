# implement — round 003

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Picked with `python3 tools/ledger.py next --status briefed,in-progress --limit 2`:
WP-4.1.1 and WP-4.1.2, both risk medium (not the high-risk tier), so both fit one run.

## WP-4.1.1 — Allocator interface

- status: `implemented` → set back to `in-progress` (gate red, see below)
- commit: `015009a` on `ai/phase-4-5`
- files: `src/stdlib/memory/allocator.ts` (new), `tests/stdlib/memory/allocator.test.ts` (new),
  `CHANGELOG.md` (one line)
- test: `tests/stdlib/memory/allocator.test.ts` — "allocator: alloc, free, realloc with a size
  argument" (+5 more in the same file, 6 tests)
- failing-first evidence: `npm run typecheck` before the module existed —
  `tests/stdlib/memory/allocator.test.ts(34,8): error TS2307: Cannot find module
  '../../../src/stdlib/memory/allocator.js'`. After: 6/6 pass.
- what it is: `alloc(size)`, `free(ptr)`, `realloc(ptr, size)` over a growable `Uint8Array` heap.
  A pointer is the block's offset in the heap, `NULL_POINTER` (0) is never a pointer (bytes 0..7
  reserved), every block is 8-byte aligned, freed blocks go on a coalescing free list (a free
  range that ends at the bump pointer is given back to it). `liveAllocations` and `liveBytes`
  are the counters the acceptance line needs. `realloc` allocates, copies the smaller of the old
  and new size, frees the old block, returns the new pointer; `realloc(NULL, n)` allocates and
  `realloc(ptr, 0)` frees.
- answers to the brief's open questions (no plan page names an allocator API, so these are
  implementer decisions, recorded here for the review lane):
  - home is `src/stdlib/memory/` as the brief's file list says; `src/stdlib/` did not exist and is
    created by this package. The typed store in `src/runtime/memory-store.ts` (STD-057, WP-082) is
    a different thing and was not touched.
  - a pointer is an offset into a `Uint8Array` (not a handle, not an object) — the same shape the
    wasm and zig runtime shims use.
  - errors are `RangeError` with a message (no diagnostic code exists for allocation; the 320-code
    catalogue has none). A refused call leaves the heap unchanged. `free(NULL_POINTER)` is a
    no-op; a double free, a pointer inside a block, and an unknown pointer are refused.
  - alignment: 8 bytes fixed here; alignment control is WP-4.1.3 and was not pre-empted (no
    alignment argument in the interface).

## WP-4.1.2 — Arena

- status: `implemented` → set back to `in-progress` (gate red, see below)
- commit: `015009a` on `ai/phase-4-5`
- files: `src/stdlib/memory/arena.ts` (new), `tests/stdlib/memory/arena.test.ts` (new),
  `CHANGELOG.md` (one line)
- test: `tests/stdlib/memory/arena.test.ts` — "arena: bump allocation and reset" (+3 more in the
  same file, 4 tests)
- failing-first evidence: `npm run typecheck` before the module existed —
  `tests/stdlib/memory/arena.test.ts(35,8): error TS2307: Cannot find module
  '../../../src/stdlib/memory/arena.js'`. After: 4/4 pass.
- what it is: a bump arena over a fixed `Uint8Array` buffer (default 64 KiB, sized at
  construction, does not grow). `alloc(size)` returns the block at the bump pointer and moves the
  pointer past it (8-byte aligned, matching the wasm shim's `$__setu_alloc`); `reset()` puts the
  pointer back at the start, empties the live set and is a no-op on an empty arena, so the next
  allocation lands at the same offset the first one did. There is no `free`.
- answers to the brief's open questions:
  - the arena is a separate type with `alloc` and `reset` (it does not implement the WP-4.1.1
    `Allocator` interface: an arena has no free and no realloc) and it does not import
    `allocator.ts`.
  - alignment is a fixed 8 bytes, no alignment argument (that is WP-4.1.3).
  - one fixed buffer sized at construction; an allocation past the end is refused with a
    `RangeError` and the bump pointer does not move. `reset()` is the only release.
  - live count: `arena.live` and `arena.usedBytes` are the arena's own counters; the leak check in
    tests is WP-4.1.4.

## Gate result — RED, pre-existing, out of scope

`bash tools/verify.sh` exits 1 on the branch with commit `015009a`. Every step is green except
one test:

```
not ok 1481 - release: the checklist reads the repository's own release facts
  tests/release/checklist.test.ts
  release checklist 0.0.4: FAIL (1 of 7)
  FAIL ledger-complete — 40 in the ledger that the index does not list
    (WP-4.1.1 … WP-5.5.4)
```

All 10 new tests pass (`# tests 2383 / # pass 2376 / # fail 1`), `tsc --noEmit`, the build, the
determinism rebuild and every docs check pass.

This is not caused by this run: at `f773d85` (the brief commit, before the code) `ops/ledger.json`
already holds 190 entries (the 40 phase 4-5 packages among them) while `ops/workpackages.json`,
which `tools/gen_registry.py` generates from `docs/setu-plan`, holds 150 — the phase 4-5 packages
have no page under `docs/setu-plan/07-engineering/workpackages/` (the briefs say so: "Plan page:
none"). `main` is in the same state. Fixing it needs plan pages for phase 4-5 (or a change to the
release checklist's `ledger-complete` rule), neither of which an implement lane may touch:
`docs/setu-plan/**` must not be edited and `gen_registry.py --check` would fail if the 40 entries
were added to the index without them.

Per the lane rule ("If the gate is red and you cannot fix it in this run, leave the branch pushed,
set the package back to `in-progress` with the failure in `--note`, and stop") both packages are
set to `in-progress` with the failure in the ledger note. The branch is pushed
(`f773d85..015009a`). The code and its tests are complete; the only thing missing is the repo-wide
index defect above. Handoff to the orchestrator: either brief the plan pages for the 40 phase 4-5
packages (so `gen_registry.py` can list them) or adjust the `ledger-complete` check, then re-run
the implement lane — the packages can go straight to `implemented`.

## Handoff payload

- files changed: `src/stdlib/memory/allocator.ts`, `src/stdlib/memory/arena.ts`,
  `tests/stdlib/memory/allocator.test.ts`, `tests/stdlib/memory/arena.test.ts`, `CHANGELOG.md`
- test evidence: before — TS2307 on both test files (module absent); after — 10/10 pass
  (`node --test dist/tests/stdlib/memory/`)
- open question: the pre-existing `release: the checklist reads the repository's own release
  facts` / `ledger-complete` failure (see above); no other open question.
