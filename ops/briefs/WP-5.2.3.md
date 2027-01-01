# Brief — WP-5.2.3: Physical core default

**Package:** WP-5.2.3 · area stdlib-sync · phase 5 · estimate 1 engineer-day · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.2.3.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/sync.md,
docs/setu-plan/03-stdlib/os.md, docs/setu-plan/04-backends/js.md, and the seed below.

## 1. Goal
Read physical cores and default to that.

Branch mission (seed): "A pool sized to the physical core count that keeps threads alive between
tokens, with a work-stealing queue for uneven rows."
Seed dependencies: 5.1. Seed metric: Setting 1. Seed acceptance: "Default is 4 on the reference laptop."

## 2. Spec quotes
- "| Effects | none |" and "| Error type | LockError |" — docs/setu-plan/03-stdlib/sync.md (At a glance); reading the core count is a host read, not an effect the module declares
- "Every function that can fail returns Result, never a panic." — sync.md (Acceptance checks)
- "Every stable backend provides this module; the shim is listed in 04-backends." — sync.md (Target support)
- "args, env, exit, cwd, platform" — docs/setu-plan/03-stdlib/os.md (Key API): no core-count function is listed there
- "| threads | worker threads |" — 04-backends/js.md, ts.md (Node 20+); "| threads | threading (GIL) |" — py.md; "| threads | no |" — lua.md, php.md; "| threads | std::thread |" — rust.md, cpp.md
- "Pool size is a manifest setting, not a code literal." — 03-stdlib/postgres.md (Notes): the closest statement the plan makes about pool sizing, for a different pool
- "A pool sized to the physical core count ..." — the branch mission (seed); "Default is 4 on the reference laptop." — the seed acceptance line

## 3. Files to touch
- `src/stdlib/sync/cores.ts` — new file: read the physical core count (Node 20 `node:os`,
  `os.availableParallelism()` counts logical CPUs — say in the run note which call is used and
  why) and export the default pool size. No `src/stdlib/sync/` directory exists on ai/phase-4-5
  yet; if WP-5.2.1 has landed, its `Pool` default in `src/stdlib/sync/pool.ts` calls this.
- `tests/stdlib/sync/cores.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Do not reuse `src/runtime/scheduler.ts` (the agent scheduler and its budgets, WP-078) — a
different scheduler. `src/concurrency/check.ts` is the compiler concurrency checker, not this.

## 4. Acceptance test
`tests/stdlib/sync/cores.test.ts` — "core default: the default pool size is the physical core
count": with the core count stubbed to 4 (the reference laptop) the exported default is 4, not 8
logical CPUs; with it stubbed to 1 the default is 1; the value is read once and a zero or
missing count falls back to 1 rather than 0 or a panic. Fails before (no module), passes after.
Metric: Setting 1.

## 5. Diagnostics
None new. A host read that fails falls back to 1 (or returns Result with LockError, sync.md
At a glance) — never a panic. No new E-code: the setting is read at runtime, not compiled.

## 6. Out of scope
The pool and its submit/shutdown (WP-5.2.1), the work-stealing deque (WP-5.2.2), the manifest
setting that overrides the default (WP-5.2.4), the WP-5.1.x primitives, the agent scheduler
`src/runtime/scheduler.ts` (WP-078), parallel matmul (WP-5.3.x), any plan document.

## 7. Open questions
- No plan page exists for this package; "Read physical cores and default to that" plus "Default is 4 on the reference laptop" is the spec we have. Recorded, not answered.
- No stdlib page names a core-count function (os.md Key API is "args, env, exit, cwd, platform"). Is this a new std.os function, or internal to std.sync?
- Is the setting a public config key (a name, a type, a default) or only an internal constant? "Pool size is a manifest setting, not a code literal" (postgres.md) is about the database pool — does it apply here? WP-5.2.4 owns the setting.
- What is "the reference laptop" — is its core count (4) written down anywhere? No page in docs/setu-plan mentions it.
- Physical vs logical: Node's `os.availableParallelism()` and `os.cpus().length` give logical CPUs; reading physical cores needs a platform call. Which does the default use, and what does it do on a container with a CPU quota?
- Backends with "| threads | no |" (lua.md, php.md): default 1, or a compile error?
- **Size:** 1 engineer-day — fits one cycle. No split proposed.
