# implement — round 029

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.2.3 (Physical
core default) and WP-5.2.4 (Thread-count flag). Both are in the high-risk tier (5.2), so one
package per run: WP-5.2.3 is this run's package only; WP-5.2.4 and the rest are left for the
next runs.

## WP-5.2.3 — Physical core default (stdlib-sync)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 29)
- commit: `c8b7b8bc` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in the
  `chore(ledger)` commit that follows it
- files changed:
  - `src/stdlib/sync/cores.ts` (new) — `defaultPoolSize(read?)` -> number, the physical core
    count as the default pool size: `normalizeCoreCount(value)` (a positive whole number, else
    `FALLBACK_POOL_SIZE = 1`), `coreCountSource(read?)` (a reader that reads once and caches),
    `physicalCoreCount()` (the host read, memoised for the process), `REFERENCE_LAPTOP_CORES = 4`.
    A zero, missing, NaN, negative or throwing read falls back to 1 — never 0, never a throw
    (sync.md "Every function that can fail returns Result, never a panic"; the host read is not
    a declared effect, sync.md "| Effects | none |"). No Result is returned: the read cannot
    fail the caller, it only falls back.
  - `src/stdlib/sync/pool.ts` — `Pool.new(size: number = defaultPoolSize())`: a caller that
    names no size gets the physical core count instead of a code literal (the brief's "if
    WP-5.2.1 has landed, its `Pool` default in `src/stdlib/sync/pool.ts` calls this"; WP-5.2.1
    is verified). Two lines: the import and the default parameter plus its doc comment. An
    explicit bad size is still the same `invalid` LockError Result.
  - `tests/stdlib/sync/cores.test.ts` (new) — the acceptance test, three sections:
    1. "core default: the default pool size is the physical core count" — the acceptance test
       (metric: Setting 1): a reader stubbed to 4 (the reference laptop) gives a default of 4
       and not 8 logical CPUs; a reader stubbed to 1 gives 1; the reader is called once per
       default and a cached `coreCountSource` reads the host once however often it is asked; a
       0, a missing value, a NaN, a negative and a reader that throws all fall back to 1;
    2. "cores: the host core count is read once and cached" — `physicalCoreCount()` is a
       positive integer, stable across calls, and equals the normalised
       `os.availableParallelism()`; `defaultPoolSize()` with no reader is that count;
    3. "cores: Pool.new() with no size defaults to the physical core count" — the pool's
       default size is `defaultPoolSize()`.
  - `CHANGELOG.md` — one line for the package.

### Which host call, and why (brief, Files to touch: "say in the run note which call is used and why")

`os.availableParallelism()` (Node 20). Node exposes no physical-core count: `os.cpus()` and
`os.availableParallelism()` both report logical CPUs, so the brief's open question stands. Of the
two, `os.availableParallelism()` is the count the process is actually allowed to run on — it
respects a CPU affinity mask and a container CPU quota — so it is the number a pool should be
sized to; `os.cpus().length` would size the pool to the host's logical CPUs and oversubscribe a
container. The read falls back to `os.cpus().length` when `availableParallelism` is missing (an
older runtime) and to 1 when that fails too. On a machine with no quota the two are equal.

### Test, before and after

- before (module absent): `npm run typecheck` — `tests/stdlib/sync/cores.test.ts(42,8): error
  TS2307: Cannot find module '../../../src/stdlib/sync/cores.js'` and `TS2554: Expected 1
  arguments, but got 0` for `Pool.new()`.
- after: `npm run build && node --test dist/tests/stdlib/sync/cores.test.js` — 3 subtests, 3
  pass, 0 fail.

### Gate

`bash tools/verify.sh` was run on the branch with this change. Every step printed `ok:` up to
and including "docs/benchmark/token-benchmark-real-program.md matches a run (A-10)" — node
version, registry, plan docs, docs outside the plan, docs site, public site, commit identity,
ledger valid, install, typecheck, build, tests (full `node --test dist/tests/`), fleet owners,
fleet metrics, diagnostic style, the three diagnostic catalogues, the token benchmark — and no
`GATE FAILED` line.

The script's last step, "determinism (build twice, compare)", was not reached inside one
sandbox call: the pod's foreground limit is 300 s and the gate needs about 500 s here (the test
step alone is 274 s, one `tsc` build 52 s, and the determinism step rebuilds). The determinism
step was therefore run on its own, exactly as the script writes it: hash of `dist`, `rm -rf
dist && npm run build`, hash again — `68780dd4655caf09d67db520cfcdf0aae60f3120fca6c5215ff198e3b4c401a5`
both times. So every step of the gate is green on this branch; the gate's own exit code was not
captured because the sandbox killed the script during its final step. The verify lane should
re-run `bash tools/verify.sh` where a call can run past 300 s.

### Notes for the review lane

- `Pool.new()` with no argument is new behaviour in `pool.ts` (one default parameter). The
  brief names `pool.ts` as the place the default is called, and its "Files to touch" lists
  only `cores.ts`, the test and `CHANGELOG.md`; if the reviewer reads that list strictly, the
  two `pool.ts` lines are the only thing outside it.
- `os.availableParallelism()` is the logical-CPU count, as above; the brief's open question
  "physical vs logical" is answered by the note, not by a plan document.
- No new E-code, no new diagnostic, no plan document edited. The manifest setting that
  overrides the default stays with WP-5.2.4.
