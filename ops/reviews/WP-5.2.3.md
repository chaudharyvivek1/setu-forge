# WP-5.2.3 review

- **Package:** WP-5.2.3 — Physical core default (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` — `src/stdlib/sync/cores.ts` (new, 114 lines),
  `tests/stdlib/sync/cores.test.ts` (new, 125 lines), `src/stdlib/sync/pool.ts` (+9/−2,
  `static new(size: number = defaultPoolSize())`), `CHANGELOG.md` one line (implement commit
  c8b7b8bc, 4 files, 247 insertions)
- **Reviewed:** 2027-01-01, round 029, review lane, with a second reviewer pass (independent
  reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md:18` `5.2 thread pool = high`)
- **Diff note:** the branch diff `git diff main...ai/phase-4-5` is cumulative and also carries
  WP-5.2.2, WP-5.2.4 (`threads.ts`, `-t N`) and other packages' ledger notes; this review is of
  c8b7b8bc's four files.

## Verdict

**BLOCK** — 3 blockers.

## Findings

- [blocker] `src/stdlib/sync/cores.ts:98` (with :16, :94–97 and the header at :22–32) — the
  exported `physicalCoreCount()` is named and documented as "the host's physical core count",
  but it returns `os.availableParallelism()` (:58) — a **logical CPU** count. The module's own
  "Why" block says so: "Node exposes no physical-core count: `os.cpus()` and
  `os.availableParallelism()` both report logical CPUs" (:24–25). The brief permits the call
  ("say in the run note which call is used and why") but not the name; the result is that the
  default pool size on a reference-laptop-shaped host (4 physical / 8 logical) is **8** — the
  number the seed acceptance line ("Default is 4 on the reference laptop") and the brief's own
  acceptance test say it must not be — and every caller (`pool.ts:236`, `threads.ts:109,127`)
  and the WP-5.2.4 setting inherit a name that asserts a fact the code contradicts. Fix: rename
  to `availableCoreCount()` (or `hostCoreCount()`) and state "logical CPUs, affinity- and
  container-quota-aware" in the JSDoc and the header line at :16. The name is used only inside
  `cores.ts` and its doc, so the rename is local to this package.

- [blocker] `CHANGELOG.md:8` — the user-facing line says `defaultPoolSize(read?)` "returns the
  machine's physical core count (4 on the reference laptop, not its 8 logical CPUs) … via
  `os.availableParallelism()`". The value *is* the logical CPU count; the sentence contradicts
  the code and itself in the same line. Fix: "the number of CPUs the process may run on
  (logical, container-quota and affinity aware), 4 on the reference laptop", dropping "not its
  8 logical CPUs".

- [blocker] `tests/stdlib/sync/cores.test.ts:58–59` (with :46–48, :106–110) — the acceptance
  test's headline assertion proves nothing about the host read. `size` comes from the stub
  (`defaultPoolSize(stub)`, :57) and `LOGICAL_CPUS` is `STUBBED_CORES * 2` (:48), so
  `assert.notEqual(size, LOGICAL_CPUS)` (:59) cannot fail while :58 passes. The only assertion
  about the real host (:106–110) asserts equality with
  `normalizeCoreCount(availableParallelism())` — i.e. with the logical count. Nothing in the
  test would fail if the implementation read logical CPUs, which it does, so the brief's
  acceptance claim ("the default is 4, not 8 logical CPUs") is unproven. The brief's §4
  prescribes the stub form, so the minimal fix is to drop the "not 8 logical CPUs" claim from
  the test title, comment and assertion (and record the gap in the run note), or to expose the
  host read through an injectable seam and assert the documented call chain.

Nits (do not block):

- [nit] `src/stdlib/sync/cores.ts:43` — `REFERENCE_LAPTOP_CORES = 4` is an exported production
  constant used only by the test (`cores.test.ts:46`); a hardware literal in the stdlib's
  public surface. Move it to the test.
- [nit] `src/stdlib/sync/cores.ts:28–29` vs :66 — the header criticises `os.cpus().length` for
  oversubscribing a container, then uses it as the fallback without noting the fallback gives
  up that guarantee.
- [nit] `src/stdlib/sync/cores.ts:76` — "The core count does not change under a running
  process" is not guaranteed: a cgroup quota or affinity-mask change moves
  `availableParallelism()` at runtime. Soften.
- [nit] `tests/stdlib/sync/cores.test.ts:115` — `Pool.new()` with no size spawns
  `availableParallelism()` workers, so the gate's cost is host-dependent (hundreds of threads
  on a large host inside `node --test`).
- [nit] `tests/stdlib/sync/cores.test.ts:33,108` — the test imports `availableParallelism`
  unguarded and asserts equality with it; on a runtime where the documented `cpus().length`
  fallback applies the test fails although the implementation is right.
- [nit] `src/stdlib/sync/cores.ts:40–49` — the module exports `CoreReader`, `normalizeCoreCount`,
  `coreCountSource`, `FALLBACK_POOL_SIZE` and `REFERENCE_LAPTOP_CORES` beyond the brief's
  "export the default pool size"; useful, but public surface the plan does not name.

## What was verified

- At head: `npx tsc -p tsconfig.json` clean (exit 0), `node --test
  dist/tests/stdlib/sync/cores.test.js` -> `# tests 3 / # pass 3 / # fail 0` (108 ms).
- Read the whole diff: `cores.ts` reads the host through `node:os` only; the fallback chain is
  `availableParallelism()` -> `cpus().length` -> 1; `normalizeCoreCount` floors and clamps to
  >= 1; `coreCountSource` caches after the first read; `defaultPoolSize(read?)` normalises and
  never throws (a throwing reader is caught at :110–115); `Pool.new(size = defaultPoolSize())`
  is the only change to `pool.ts` and is allowed by brief §3.
- Determinism: no timestamp, no randomness, no map-order dependence in the new code.
- Second reviewer pass (high-risk tier): independent sub-agent over the diff, the brief and the
  verify block; it returned **BLOCK** with the same naming, CHANGELOG and vacuous-assertion
  findings, plus the nits recorded above.

## Scope check

In brief: `src/stdlib/sync/cores.ts` new, `tests/stdlib/sync/cores.test.ts` new, one
`CHANGELOG.md` line, and the `Pool.new` default in `src/stdlib/sync/pool.ts` (brief §3: "if
WP-5.2.1 has landed, its `Pool` default in `src/stdlib/sync/pool.ts` calls this"). No
`docs/setu-plan/**` edit, no new dependency, no new E-code, no commented-out code, no TODO;
`src/runtime/scheduler.ts` (WP-078) and `src/concurrency/check.ts` are not reused. Out of
brief and untouched: the pool's submit/shutdown (WP-5.2.1), the deque (WP-5.2.2), the manifest
setting (WP-5.2.4), the WP-5.1.x primitives, parallel matmul (WP-5.3.x), any plan document.
Brief's open question "physical vs logical" is answered in the module header (:22–32) and the
run note, as the brief asked; the answer is that the value is a logical count.

## Verifier block (ops/verifies/WP-5.2.3.md, quoted)

```
WP-5.2.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line); re-run after the rebase: exit 0, 20 of 20 ok
  before: tests/stdlib/sync/cores.test.ts -> fail (as expected) — `npx tsc -p tsconfig.json --noEmit` -> exit 2, `tests/stdlib/sync/cores.test.ts(42,8): error TS2307: Cannot find module '../../../src/stdlib/sync/cores.js' or its corresponding type declarations.` then `tests/stdlib/sync/cores.test.ts(115,21): error TS2554: Expected 1 arguments, but got 0.`; `node --test dist/tests/stdlib/sync/cores.test.js` -> exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/scratch/work/base/dist/src/stdlib/sync/cores.js'`
  after:  tests/stdlib/sync/cores.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```
