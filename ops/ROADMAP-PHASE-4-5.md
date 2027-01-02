# Phase 4-5 schedule (one shared branch)

**Source:** Setu Forge AI Development Roadmap v1.0 (1,000 pages), phases 4 and 5.
**Branch:** `ai/phase-4-5` - one shared branch for every package of this schedule.
**Lanes:** the 8 existing lane crons, every 15 minutes, staggered minutes 0, 2, 5, 7, 9, 11, 13, 14.
**Scope:** 40 work packages - phase 4 (Memory and IO: 4.1-4.5) and phase 5 (Concurrency: 5.1-5.5).
**Result:** 40 of 40 merged - final report: `ops/runs/final-report-phase-4-5.md`.

## The packages

| Branch | Risk | Packages |
|---|---|---|
| 4.1 std.memory | medium | WP-4.1.1 - WP-4.1.4 |
| 4.2 std.fs | low | WP-4.2.1 - WP-4.2.4 |
| 4.3 std.io | low | WP-4.3.1 - WP-4.3.4 |
| 4.4 mmap + GGUF reader | high | WP-4.4.1 - WP-4.4.4 |
| 4.5 buffer views and lifetimes | high | WP-4.5.1 - WP-4.5.4 |
| 5.1 std.sync | high | WP-5.1.1 - WP-5.1.4 |
| 5.2 thread pool | high | WP-5.2.1 - WP-5.2.4 |
| 5.3 parallel matmul | high | WP-5.3.1 - WP-5.3.4 |
| 5.4 atomics | medium | WP-5.4.1 - WP-5.4.4 |
| 5.5 determinism | medium | WP-5.5.1 - WP-5.5.4 |

Risk tiers: high = memory safety, threads, mmap. Medium = allocator, atomics, determinism.
Low = file and binary IO. The risk is in the ledger note of each package.

## How the lanes run

research -> briefed -> implement -> implemented -> verify -> verified -> review -> reviewed ->
integrate -> merged (bug-fix on needs-fix). All of it on `ai/phase-4-5`; the integrate lane
squash-merges that branch into `main` one package at a time and rebases it afterwards.

## Rules

- One package at a time, one gate per merge (`bash tools/verify.sh` on the branch and on main).
- Never delete `ai/phase-4-5`.
- `python3 tools/ledger.py sync` rebuilds `order` from `ops/workpackages.json` and would drop
  these 40 ids from the order: re-append them (or do not run sync) while this schedule is live.
- The state lives in `ops/state.json` (status running, deadline 2027-01-15); the report lane
  pauses every lane cron when the deadline passes.
