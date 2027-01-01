# WP-5.2.3 review

- **Package:** WP-5.2.3 — Physical core default (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 4b06dfb2 — `src/stdlib/sync/cores.ts` (new, 120 lines),
  `tests/stdlib/sync/cores.test.ts` (new, 124 lines, 3 tests), `src/stdlib/sync/pool.ts`
  (`Pool.new(size = defaultPoolSize())`), `CHANGELOG.md` one line. Fix round 1: ecc5cfc7 (rename
  to `availableCoreCount`), a7c1d990 (CHANGELOG line), 529de942 (drop the vacuous assertion)
- **Reviewed:** 2027-01-01, round 035, review lane — re-review after fix round 1, with a second
  reviewer pass (independent reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md`
  `5.2 thread pool = high`)
- **Diff note:** `git diff main...ai/phase-4-5` is cumulative over the whole branch; this review
  is of `cores.ts`, its test and the Pool default at head 4b06dfb2. The previous review
  (round 029) returned BLOCK on 3 blockers; all three are closed at head (below). Since then
  WP-5.2.4 (b7fdd56e) made `Pool.new()` default to `activeThreadCount()`, which falls back to
  `defaultPoolSize()` when no `-t` flag was given — the WP-5.2.3 default still holds.

## Verdict

**SHIP** — no blocker; nits only.

## Prior blockers — re-checked at head

- **Naming** (`src/stdlib/sync/cores.ts:103`) — fixed: the exported reader is
  `availableCoreCount()`, documented at `:14-17`, `:35-36`, `:101-102` as a logical CPU count
  (`os.availableParallelism()`, affinity- and container-quota aware), not a physical-core count;
  no `physicalCoreCount` symbol remains in `src/` or `tests/`.
- **CHANGELOG line** (`CHANGELOG.md:11`) — fixed: says the value is the number of CPUs the
  process may run on, a logical CPU count (4 on the reference laptop).
- **Vacuous assertion** (`tests/stdlib/sync/cores.test.ts:52-59`, `:105-110`) — fixed: the
  `assert.notEqual(..., 8)` line is gone; the test stubs the reader to 4 and asserts
  `defaultPoolSize(stub) === 4` and one read, stubs to 1 and asserts 1, and asserts
  `availableCoreCount() === normalizeCoreCount(availableParallelism())` and
  `defaultPoolSize() === availableCoreCount()`.

## Findings

Nits only (do not block):

- [nit] `src/stdlib/sync/pool.ts:261` — `Pool.new`'s JSDoc still says "the physical core count";
  stale wording after the rename (the default is `activeThreadCount()`, which falls back to the
  logical CPU count `defaultPoolSize()`). Same wording at `src/stdlib/sync/threads.ts:31` and
  `src/cli.ts:213`.
- [nit] `src/stdlib/sync/cores.ts:43-47` — `REFERENCE_LAPTOP_CORES = 4` is an exported production
  constant used only by the test.
- [nit] `src/stdlib/sync/cores.ts:29-31` vs `:69-71` — the header criticises `os.cpus().length`
  for oversubscribing a container, then uses it as the fallback without noting the fallback
  gives up the affinity/quota guarantee.
- [nit] `src/stdlib/sync/cores.ts:80` — "the core count does not change under a running process"
  is not guaranteed (a cgroup quota or affinity-mask change moves `availableParallelism()`).
- [nit] `tests/stdlib/sync/cores.test.ts:35`, `:107`, `:120` — the test imports
  `availableParallelism` unguarded and asserts equality with it, so on a runtime where the
  documented `cpus().length` fallback applies it would fail although the code is right.
- [nit] `src/stdlib/sync/cores.ts:40-50` — exports `CoreReader`, `normalizeCoreCount`,
  `coreCountSource`, `FALLBACK_POOL_SIZE`, `REFERENCE_LAPTOP_CORES` beyond the brief's "export
  the default pool size"; and `:35` still names the old `physicalCoreCount` symbol in prose.

## Scope check

In brief: `src/stdlib/sync/cores.ts` new (the core count read, the normalise rule, the cached
default, documented why `os.availableParallelism()` is the call), `tests/stdlib/sync/cores.test.ts`
new (the acceptance test), `Pool.new` default calling `defaultPoolSize()`, one `CHANGELOG.md`
line. No new diagnostic code, no `docs/setu-plan/**` edit, no new dependency, no commented-out
code, no TODO. Out of brief and untouched: the pool's submit/shutdown (WP-5.2.1), the deque
(WP-5.2.2), the `-t N` setting (WP-5.2.4), WP-5.1.x, `src/runtime/scheduler.ts`, parallel
matmul (WP-5.3.x).

The brief's acceptance test is present: "core default: the default pool size is the host core
count" — a reader stubbed to 4 gives 4, stubbed to 1 gives 1, read once, and 0 / missing / NaN /
negative / throwing all fall back to 1, never 0 and never a throw.

## Verifier block (quoted)

```
WP-5.2.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/sync/cores.test.ts at c8b7b8bc (ecc5cfc7^, worktree, head test copied in)
          -> fail (as expected): npx tsc -p tsconfig.json exit 2,
          `tests/stdlib/sync/cores.test.ts(43,3): error TS2305: Module
          '"../../../src/stdlib/sync/cores.js"' has no exported member 'availableCoreCount'.`;
          node --test exit 1, `SyntaxError: The requested module
          '../../../src/stdlib/sync/cores.js' does not provide an export named 'availableCoreCount'`,
          `# tests 1 / # pass 0 / # fail 1`
  after:  tests/stdlib/sync/cores.test.ts at head a3a357c4 -> pass (exit 0,
          `# tests 3 / # pass 3 / # fail 0`): "core default: the default pool size is the host
          core count", "cores: the host core count is read once and cached", "cores: Pool.new()
          with no size defaults to the host core count"
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

(`ops/verifies/WP-5.2.3.md`, verified 2027-01-01 round 034 after fix round 1.)

## Lane run

At head 4b06dfb2: `npx tsc -p tsconfig.json` exit 0; `node --test dist/tests/stdlib/sync/cores.test.js`
-> exit 0, 3 tests, 3 pass, 0 fail. On this host (`availableParallelism() = 1`):
`availableCoreCount() = 1`, `defaultPoolSize() = 1`, `Pool.new()` size 1.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief and the files at `ai/phase-4-5`, checked the
three fixed blockers, read `Pool.new` and `activeThreadCount()`, and ran the cores test: no
blocker, 8 nits (the stale "physical" JSDoc in `pool.ts:261`, the test-only exported constant,
the fallback caveat, the caching assumption, the unguarded `availableParallelism` import in the
test, extra exports, the old symbol name in prose). Verdict SHIP, folded in above.
