# Brief — WP-5.1.1: Thread spawn and join

**Package:** WP-5.1.1 · area stdlib-sync · phase 5 · estimate 3 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.1.1.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/sync.md,
docs/setu-plan/01-language/reference/spawn.md, docs/setu-plan/04-backends/js.md, and the seed below.

## 1. Goal
spawn(fn) returns a handle with join.

Branch mission (seed): "The concurrency primitives the runtime needs, implemented over the platform threads of each backend."
Seed dependencies: none. Seed metric: Functions 2.

## 2. Spec quotes
- "Mutex, channel, atomic, once, barrier." — docs/setu-plan/03-stdlib/sync.md (Purpose); Key API: "Mutex, channel, atomic, Once, Barrier"
- "| Effects | none |" and "| Error type | LockError |" — sync.md (At a glance)
- "Every primitive documents its fairness and memory order." — sync.md (Notes)
- "Every stable backend provides this module; the shim is listed in 04-backends." — sync.md (Target support)
- "The module's own test suite runs on every stable backend." and "Every function that can fail returns Result, never a panic." — sync.md (Acceptance checks)
- "spawn starts a task and returns a Task[T] handle." / "A spawned closure may not capture a reference to a local mut binding; capture by value is required." — docs/setu-plan/01-language/reference/spawn.md (Meaning, Rules)
- "| threads | worker threads |" — docs/setu-plan/04-backends/js.md (Feature matrix); "| threads | threading (GIL) |" — py.md; "| threads | no |" — lua.md, php.md
- "spawn(fn) returns a handle with join." / "Two threads run and join." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/sync/thread.ts` — new file: `spawn(fn)` returning a handle with `join()`; over the
  platform thread of the backend (Node `node:worker_threads` per js.md "worker threads").
  No `src/stdlib/sync/` directory exists yet — this is the first package of branch 5.1.
- `tests/stdlib/sync/thread.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Do not reuse `src/concurrency/check.ts` — that is the compiler-side concurrency checker (WP-069,
E6007/E6010/E6011), not a runtime thread.

## 4. Acceptance test
`tests/stdlib/sync/thread.test.ts` — "thread spawn and join: two threads run and join": spawn two
threads that each write a distinct value (or touch a shared atomic counter), join both, and assert
both ran and both joins returned; a join on an already-joined handle is an error Result (LockError),
never a throw. Fails before (no module), passes after. Metric: Functions 2.

## 5. Diagnostics
None new at the compiler level. A join failure or a bad handle is the LockError error value
(sync.md, At a glance), returned as Result, never a panic. The send rule is E6007
(docs/setu-plan/02-compiler/diagnostics/E6007.md), owned by `src/concurrency/check.ts`, not here.

## 6. Out of scope
Mutex, channel, atomic, Once, Barrier (WP-5.1.2–WP-5.1.4), the concurrency checker
(`src/concurrency/check.ts`, WP-069), the language `spawn`/Task[T] lowering (spawn.md), the
thread pool (WP-5.2.x), atomics (WP-5.4.x), parallel matmul (WP-5.3.x), any plan document.

## 7. Open questions
- No plan page exists for this package; sync.md's Key API names Mutex, channel, atomic, Once, Barrier but no thread spawn/join — the seed's "spawn(fn) returns a handle with join" is the spec we have. Recorded, not answered.
- Is this the same `spawn` as the language construct in spawn.md (returns Task[T] on the runtime scheduler), or a separate lower-level std.sync function? The seed says "handle with join".
- What does `join()` return — unit, the closure's value, or Result[unit, LockError]? Which failure does LockError cover here?
- Backends with "| threads | no |" (lua.md, php.md): does the module fail to compile there (an E8xxx code, per spawn.md) or fall back to a single-thread stub?
- Are threads OS threads (Node worker_threads) or cooperative tasks? Is a thread's closure limited to capturing by value (spawn.md Rules)?
- **Size:** 3 engineer-days, high risk — likely more than one cycle. Proposed split: (a) spawn + handle + join with the two-thread test, (b) the error paths and the per-backend thread mapping. Orchestrator decides.
