# bug-fix — round 038

Lane: bug-fix (`ops/lanes/bugfix.md`). Branch: `ai/phase-4-5`. Scope: phases 4-5.

`python3 tools/ledger.py next --status needs-fix --limit 3` returned WP-5.2.1 (Pool) and
WP-5.2.4 (Thread-count flag). Both were reviewed BLOCK at round 037.

## WP-5.2.1 — Pool (stdlib-sync, phase 5) — blocked

- **Finding (blocker, surviving):** `src/stdlib/sync/pool.ts:203` — `fail` takes the job from
  the module-level `current`, so a detached rejection from a finished task fails the next task
  on the same worker and its value is lost.
- **Rounds used:** 3 — round 029 (fix round 1), round 034 (fix round 2), round 037 (fix round 3,
  per-worker promise queue). The round-037 re-review still BLOCKs on the same root.
- **Action:** per lane rule 5, `WP-5.2.1 -> blocked` with the surviving finding in the ledger
  note. Branch kept, no code touched this round.
- **Verdict:** blocked.

## WP-5.2.4 — Thread-count flag (stdlib-sync, phase 5) — fix round 3

- **Findings (2 blockers, one root):**
  1. `src/stdlib/sync/threads.ts:125` with `src/cli.ts:1146` — `setThreadCount(resolveThreadCount(flag))`
     was called unconditionally, and a flagless `resolveThreadCount` answers `ok(defaultPoolSize())`;
     on a host with more than 8 CPUs that default is refused by `parseThreadCount`, so the
     previous `-t` count stayed active.
  2. `src/cli.ts:381` — `runNode` always wrote `SETU_THREAD_COUNT: String(activeThreadCount())`,
     handing a flagless run a fabricated default (out of range on a >8-CPU host).
- **Fix (53298664):**
  - `src/stdlib/sync/threads.ts` — added `recordedThreadCount(): number | undefined` (the count
    a flag recorded, undefined otherwise).
  - `src/cli.ts` — `runProgram` calls `resetThreadCount()` and calls `setThreadCount` only when
    `parsed.options.get("threads") !== undefined`; `runNode` builds its env through
    `envWithThreadCount()`, which adds `SETU_THREAD_COUNT` only when `recordedThreadCount()` is
    defined.
- **Probe:** `setThreadCount(3)` then a flagless `run` -> `activeThreadCount() === defaultPoolSize()`,
  `recordedThreadCount() === undefined` (previously stayed 3).
- **Gate:** `bash tools/verify.sh` -> exit 0 (VERIFY PASSED, 22 of 22 checks ok; determinism
  `5d10d376…`).
- **Verdict:** fixed; `WP-5.2.4 -> implemented` (fix round 3). Nits not addressed (not blocking).
