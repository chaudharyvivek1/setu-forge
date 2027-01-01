# Research — round 011

- WP-5.2.1 — picked pending; brief `ops/briefs/WP-5.2.1.md`; acceptance test `tests/stdlib/sync/pool.test.ts` — "pool: tasks run and complete" (a pool of size 4, 100 submitted tasks each write their own slot, every task runs exactly once, 4 workers alive, shutdown stops them; a submit after shutdown is a LockError Result, never a throw).
- WP-5.2.2 — picked pending; brief `ops/briefs/WP-5.2.2.md`; acceptance test `tests/stdlib/sync/deque.test.ts` — "work stealing: uneven tasks finish in balanced time" (four deques, one worker with 1000 tasks and three with 1, idle workers steal; every task ran once and per-worker counts are within a stated factor of the mean).
- WP-5.2.3 — picked pending; brief `ops/briefs/WP-5.2.3.md`; acceptance test `tests/stdlib/sync/cores.test.ts` — "core default: the default pool size is the physical core count" (core count stubbed to 4 gives 4, not 8 logical; stubbed to 1 gives 1; a zero or missing count falls back to 1, never a panic).

All three briefs existed in seeded form and were tightened, not rewritten: verified against
ops/ROADMAP-PHASE-4-5.md (branch 5.2 thread pool, risk high), docs/setu-plan/03-stdlib/sync.md
(STD-042), docs/setu-plan/03-stdlib/os.md (STD-020), docs/setu-plan/03-stdlib/postgres.md
("Pool size is a manifest setting, not a code literal"), docs/setu-plan/01-language/reference/
spawn.md (LANG-074), parallel-for.md (LANG-084), docs/setu-plan/04-backends/js.md, ts.md,
py.md, lua.md, php.md, rust.md, cpp.md (threads row), docs/setu-plan/02-compiler/diagnostics/
E8005.md, and the code already on ai/phase-4-5 (no `src/stdlib/sync/` directory exists yet;
src/runtime/scheduler.ts is WP-078's agent scheduler, not a thread pool; src/concurrency/check.ts
is the compiler concurrency checker WP-069). No plan page exists for any phase 4-5 package and
no page under docs/setu-plan mentions a thread pool, work stealing or physical core count —
recorded as open questions, not answered. Each brief is 60 lines or fewer.
