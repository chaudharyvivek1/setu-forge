# Brief — WP-5.1.2: Mutex

**Package:** WP-5.1.2 · area stdlib-sync · phase 5 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.1.2.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md (branch 5.1 std.sync, risk high),
docs/setu-plan/03-stdlib/sync.md, docs/setu-plan/01-language/reference/mutex.md,
docs/setu-plan/04-backends/{js,py,rust,cpp,lua,php}.md, and the seed below.

## 1. Goal
lock and unlock with a guard value.

Branch mission (seed): "The concurrency primitives the runtime needs, implemented over the platform threads of each backend."
Seed dependencies: none. Seed metric: Functions 2.

## 2. Spec quotes
- "Mutex, channel, atomic, once, barrier." — docs/setu-plan/03-stdlib/sync.md (Purpose / Key API)
- "| Effects | none |", "| Error type | LockError |", "lock is O(1) uncontended; channel send blocks when full." — sync.md (Cost and effects)
- "Every primitive documents its fairness and memory order." — sync.md (Notes)
- "A mutex guards a value. with takes the lock, runs the closure and releases it even on error." — docs/setu-plan/01-language/reference/mutex.md (Meaning); Syntax: `let m = Mutex.new(0)` / `let v = m.with(|x| x + 1)`
- "Lock order is declared per type to prevent deadlock; the checker rejects a cycle." — mutex.md (Rules); "a cycle between two types is a compile error (E6010)." (Edge cases)
- "Python: threading.Lock; Java: ReentrantLock; JS: a single-threaded no-op; Go: sync.Mutex." — mutex.md (Lowering to targets); no Rust/C++ entry
- "Every function that can fail returns Result, never a panic." — sync.md (Acceptance checks)
- "The counter test is exact over 100k increments." — the package's acceptance line (seed)

## 3. Files to touch
- `src/stdlib/sync/mutex.ts` — new file: `Mutex.new(v)`, `lock()`, `unlock()`, `with(fn)`
  (lock → run → unlock even on error). `src/stdlib/sync/` does not exist yet on this branch —
  if WP-5.1.1 (`thread.ts`) has not landed, this file creates the directory.
- `tests/stdlib/sync/mutex.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Not `src/concurrency/check.ts` (WP-069 compiler concurrency checker, E6007/E6010/E6011), not
`src/atomic/**` (WP-5.4.x), not `src/backend/**` (that is WP-5.1.4).

## 4. Acceptance test
`tests/stdlib/sync/mutex.test.ts` — "mutex: the counter test is exact over 100k increments":
several threads each take the lock, increment the guarded counter and unlock; after join the
counter is exactly 100000 (not fewer). Also: `with(|x| ...)` returns the closure's value and
releases the lock even when the closure throws (mutex.md Meaning); a double unlock or an unlock
of a mutex not held is a LockError error value (Result), never a throw. Fails before (no
module), passes after. Metric: Functions 2.

## 5. Diagnostics
None new at the compiler level. A bad lock/unlock is the LockError error value (sync.md, At a
glance), returned as Result, never a panic. E6010 (lock-order cycle) and E6012 (task outlives
its task group) are compiler diagnostics owned by `src/concurrency/check.ts`, not this package.

## 6. Out of scope
spawn/join (WP-5.1.1), channels (WP-5.1.3), backend emit (WP-5.1.4), atomics (WP-5.4.x), the
lock-order declaration syntax and its checker, Once/Barrier (named in sync.md, no package in
this schedule), the thread pool (WP-5.2.x), parallel matmul (WP-5.3.x), any plan document.

## 7. Open questions
- No plan page exists for this package. sync.md's Key API names `Mutex` but not its methods; mutex.md's `Mutex.new(0)` / `m.with(|x| x + 1)` is the language form, the seed says "lock and unlock with a guard value" — is the std.sync API `lock`/`unlock`/`with`, or only the language construct?
- Is the mutex reentrant? mutex.md does not say (Java's ReentrantLock is, Python's threading.Lock is not).
- What fairness and memory order does the lock guarantee? sync.md: "Every primitive documents its fairness and memory order." — the plan leaves the value open.
- Backends whose threads row is "no" (lua.md, php.md) or "a single-threaded no-op" (js.md): is the mutex a no-op stub there, or an E8xxx refusal (mutex.md Edge cases)?
- Does `with` require the closure to capture by value, as spawn.md requires for a spawned closure?
- **Size:** 2 engineer-days, high risk — may exceed one cycle. Proposed split: (a) lock/unlock/with and the counter test, (b) LockError paths and the per-backend mapping. Orchestrator decides.
