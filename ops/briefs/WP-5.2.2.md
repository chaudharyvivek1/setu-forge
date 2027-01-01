# Brief — WP-5.2.2: Work-stealing queue

**Package:** WP-5.2.2 · area stdlib-sync · phase 5 · estimate 4 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.2.2.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/sync.md,
docs/setu-plan/01-language/reference/parallel-for.md, docs/setu-plan/04-backends/js.md, and the seed.

## 1. Goal
A per-thread deque with stealing.

Branch mission (seed): "A pool sized to the physical core count that keeps threads alive between
tokens, with a work-stealing queue for uneven rows."
Seed dependencies: 5.1. Seed metric: Structures 1.

## 2. Spec quotes
- "Every primitive documents its fairness and memory order." — docs/setu-plan/03-stdlib/sync.md (Notes); the deque is a primitive and must state both
- "| Effects | none |" and "| Error type | LockError |" — sync.md (At a glance)
- "Every function that can fail returns Result, never a panic." — sync.md (Acceptance checks)
- "Every stable backend provides this module; the shim is listed in 04-backends." — sync.md (Target support)
- "par for runs the iterations in parallel and waits for all of them to finish." / "The body may only write to distinct indices; a shared write is rejected by the checker." — 01-language/reference/parallel-for.md (Meaning, Rules); uneven rows are the uneven case the deque exists for
- "The body may only write to distinct indices; a shared write is rejected (E6021)." — parallel-for.md (Edge cases)
- "| threads | worker threads |" — 04-backends/js.md, ts.md; "| threads | no |" — lua.md, php.md; "| threads | std::thread |" — rust.md, cpp.md

## 3. Files to touch
- `src/stdlib/sync/deque.ts` — new file: a per-thread deque with `push` (own end), `pop` (own end)
  and `steal` (from another thread's other end). If WP-5.2.1 has landed, the pool in
  `src/stdlib/sync/pool.ts` is the caller; do not change its public shape in this package.
  No `src/stdlib/sync/` directory exists on ai/phase-4-5 yet.
- `tests/stdlib/sync/deque.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package. `docs/setu-plan/**` — must NOT be edited.
Do not reuse `src/concurrency/check.ts` (compiler concurrency checker, WP-069) or `stringPool`
in `src/backend/wasm/emit.ts` — both are unrelated.

## 4. Acceptance test
`tests/stdlib/sync/deque.test.ts` — "work stealing: uneven tasks finish in balanced time": four
workers each own a deque; one worker gets 1000 long tasks and the others get 1 short task each;
the idle workers steal, and the run asserts every task ran exactly once and the slowest worker
did not do all 1000 (per-worker task counts are within a stated factor of the mean). Fails
before (no module; the uneven case is all on one thread), passes after. Metric: Structures 1.

## 5. Diagnostics
None new. A steal from an empty deque is a value (empty/None), not an error; a misuse that can
fail returns Result with LockError (sync.md, At a glance), never a panic. A target with
"| threads | no |" (lua.md, php.md) fails with an E8xxx code naming the target
(parallel-for.md, Edge cases).

## 6. Out of scope
The pool itself and `submit`/`shutdown` (WP-5.2.1), the physical-core default (WP-5.2.3),
the sizing setting (WP-5.2.4), the WP-5.1.x primitives, the concurrency checker, parallel
matmul (WP-5.3.x), any plan document.

## 7. Open questions
- No plan page exists for this package and sync.md's Key API names no deque — the seed's "A per-thread deque with stealing" is the spec we have. Recorded, not answered.
- Is the deque public std.sync API or internal to the pool? The seed metric says Structures 1.
- Which memory order does the deque document (sync.md Notes)? Is stealing lock-free or under a mutex (WP-5.1.2)?
- What is the "balanced time" threshold the test asserts — a factor of the mean, or a wall-clock bound? No number is given in the plan.
- Does `par for` (parallel-for.md) become the first caller, or does it keep its own lowering ("Python: a thread pool map; JS: Promise.all on chunks")?
- Backends with "| threads | no |": compile error, or a single-threaded deque with no stealing?
- **Size:** 4 engineer-days, high risk — the largest package of branch 5.2 and likely more than one cycle. Proposed split: (a) the deque alone (push/pop/steal) with its own unit test, (b) wiring it into the pool and the uneven-tasks acceptance test. Orchestrator decides.
