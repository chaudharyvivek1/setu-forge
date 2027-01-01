# Brief — WP-5.2.1: Pool

**Package:** WP-5.2.1 · area stdlib-sync · phase 5 · estimate 3 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.2.1.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/sync.md,
docs/setu-plan/01-language/reference/spawn.md, docs/setu-plan/04-backends/js.md, and the seed below.

## 1. Goal
A pool with a fixed size and a submit call.

Branch mission (seed): "A pool sized to the physical core count that keeps threads alive between
tokens, with a work-stealing queue for uneven rows."
Seed dependencies: 5.1. Seed metric: Functions 2.

## 2. Spec quotes
- "Mutex, channel, atomic, once, barrier." — docs/setu-plan/03-stdlib/sync.md (Purpose, Key API: no pool is named there)
- "| Effects | none |" and "| Error type | LockError |" — sync.md (At a glance); "Every primitive documents its fairness and memory order." — sync.md (Notes)
- "Every function that can fail returns Result, never a panic." — sync.md (Acceptance checks)
- "Every stable backend provides this module; the shim is listed in 04-backends." — sync.md (Target support)
- "spawn starts a task and returns a Task[T] handle. The task runs on the runtime's scheduler." — docs/setu-plan/01-language/reference/spawn.md (Meaning); the pool is that scheduler
- "| threads | worker threads |" — 04-backends/js.md, ts.md; "| threads | threading (GIL) |" — py.md; "| threads | no |" — lua.md, php.md; "| threads | std::thread |" — rust.md, cpp.md
- "par for runs the iterations in parallel and waits for all of them to finish." / "Python: a thread pool map; JS: Promise.all on chunks; Java: parallelStream; Go: errgroup." — 01-language/reference/parallel-for.md (Meaning, Lowering)

## 3. Files to touch
- `src/stdlib/sync/pool.ts` — new file: a `Pool` with a fixed size, `submit(fn)` and `shutdown()`,
  over worker threads that stay alive between submits. No `src/stdlib/sync/` directory exists on
  ai/phase-4-5 yet (WP-5.1.1–5.1.4 own `thread.ts`, `mutex.ts`, `channel.ts`): build on WP-5.1.1's
  thread primitive if it has landed, and say in the run note if it has not.
- `tests/stdlib/sync/pool.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package. `docs/setu-plan/**` — must NOT be edited.
Do not reuse `src/concurrency/check.ts` (the compiler concurrency checker, WP-069) or
`stringPool` in `src/backend/wasm/emit.ts` — both are unrelated.

## 4. Acceptance test
`tests/stdlib/sync/pool.test.ts` — "pool: tasks run and complete": a pool of size 4, submit 100
tasks that each write their own index into their own result slot, wait for all of them, and
assert every task ran exactly once, 4 workers were alive, and `shutdown()` stops them;
submitting to a shut-down pool is a LockError Result, never a throw. Fails before (no module),
passes after. Metric: Functions 2.

## 5. Diagnostics
None new at the compiler level. A bad submit or a shut-down pool is the LockError error value
(sync.md, At a glance), returned as Result, never a panic. A target with "| threads | no |"
(lua.md, php.md) fails with an E8xxx code naming the target, never a silent change
(parallel-for.md, Edge cases). Related: docs/setu-plan/02-compiler/diagnostics/E8005.md
("Use spawn with a thread pool, or drop the target.").

## 6. Out of scope
The work-stealing deque (WP-5.2.2), the physical-core default (WP-5.2.3), pool sizing from a
setting (WP-5.2.4), the primitives of WP-5.1.x (mutex, channel, atomic, Once, Barrier), the
concurrency checker `src/concurrency/check.ts`, parallel matmul (WP-5.3.x), any plan document.

## 7. Open questions
- No plan page exists for this package and sync.md's Key API does not name a pool; the seed's "A pool with a fixed size and a submit call" is the spec we have. Recorded, not answered.
- Is the pool a public std.sync type, or an internal runtime object behind `spawn` (spawn.md: "the runtime's scheduler") and `par for`? The seed metric says Functions 2.
- What does `submit` return — a handle with join/await, a Task[T] (spawn.md), or nothing? When the queue is full does it block, grow, or return a LockError Result?
- Default size: one per physical core (branch mission) or the logical count? WP-5.2.3 owns reading the core count.
- Backends with "| threads | no |": compile error, or a single-threaded inline fallback?
- **Size:** 3 engineer-days, high risk — likely more than one cycle. Proposed split: (a) fixed-size pool + submit + shutdown + the 100-task test, (b) the error paths and the per-backend thread mapping. Orchestrator decides.
