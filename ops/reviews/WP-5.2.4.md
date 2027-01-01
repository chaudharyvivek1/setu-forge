# WP-5.2.4 review

- **Package:** WP-5.2.4 — Thread-count flag (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 1b8e811d — `src/stdlib/sync/threads.ts` (133 lines),
  `src/cli.ts` (`-t` / `--threads` option and `runProgram`), `src/stdlib/sync/pool.ts`
  (`Pool.new(size = activeThreadCount())`, line 265), `tests/cli/thread-flag.test.ts` (6 tests),
  `CHANGELOG.md` one line. Fix round 1: f887aa39.
- **Reviewed:** 2027-01-01, round 036, review lane — re-review after the round-030 BLOCK, with a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  `ops/ROADMAP-PHASE-4-5.md` `5.2 thread pool = high`)
- **Diff note:** `git diff main...ai/phase-4-5` is cumulative over the whole branch; this review
  is of the WP-5.2.4 files at head 1b8e811d. The previous review (round 030) returned BLOCK on
  4 blockers; the wiring and wording ones are closed, one deeper gap remains (below).

## Verdict

**BLOCK** — 1 blocker: the flag is recorded in the CLI process, but `setuc run` runs the program
in a child node process with no env or argv carrying the count, so `-t N` still has no
observable effect on the run it is documented for.

## Prior blockers — re-checked at head

- **`-t` never reaches the pool** (`src/stdlib/sync/pool.ts:265`, import at `:87`) — fixed:
  `Pool.new(size: number = activeThreadCount())`; `threads.ts:48-49` imports only a type and
  `cores.ts`, so no import cycle. `-t 2` -> `Pool.new().size === 2` (verified in the test).
- **Vacuous assertion** (`tests/cli/thread-flag.test.ts:60-65`) — fixed: after the parse check
  it calls `Pool.new()` and asserts `pool.value.size === n`, then shuts the pool down.
- **Help / CHANGELOG wording** (`src/cli.ts:211-213`, `CHANGELOG.md:7`,
  `src/stdlib/sync/threads.ts:36-40`) — fixed: "the available CPU count".
- **Physical vs logical core count** (`src/cli.ts:213`, `threads.ts:31`, test title `:82`,
  `CHANGELOG.md:7`) — fixed: all say the available (logical) CPU count.

## Findings

- [blocker] `src/cli.ts:1143` (with `src/cli.ts:375-378`, `:1167`, `src/stdlib/sync/pool.ts:265`,
  `src/cli.ts:211-213`) — **the flag is still inert for the command it is documented on.**
  `runProgram` stores the count in the CLI process's module state (`setThreadCount(threads.value)`
  at `src/cli.ts:1143`, stored in `active` at `src/stdlib/sync/threads.ts:114-123`), then runs
  the program in a *child* process: `runNode` is `spawnSync(process.execPath, [modulePath],
  { encoding, timeout, maxBuffer })` at `src/cli.ts:375-378` with no env or argv carrying the
  count, called at `:1167` (and `:1207` for the multi-module path). The only consumer of
  `activeThreadCount()` is `Pool.new()` (`src/stdlib/sync/pool.ts:265`), which the CLI's run
  path never calls, and the JS backend emits no std.sync pool runtime (no reference to pool /
  threads under `src/backend/js/`), so a `setuc run` program cannot observe the count at all.
  The help line the user reads (`src/cli.ts:211-212`, "-t <n> ... sets the size of the std.sync
  thread pool") and `CHANGELOG.md:7` still promise an effect the run path does not deliver; the
  acceptance test cannot see it because it injects a fake `runNode`
  (`tests/cli/thread-flag.test.ts:43-46`) and asserts in-process (`:60-65`). Fix, one of:
  (a) carry the count across the process boundary — pass it from `runNode` (`src/cli.ts:375`) as
  an env var or argv and have `activeThreadCount()` / the emitted runtime read it — or
  (b) if that is out of this package's scope, narrow the wording at `src/cli.ts:211-213`,
  `src/stdlib/sync/threads.ts:36-40` and `CHANGELOG.md:7` to say the count sizes `Pool.new()` in
  the calling process (the API), and record child-process propagation as an explicit follow-up
  in `ops/briefs/WP-5.2.4.md`.

Nits (do not block):

- [nit] `ops/briefs/WP-5.2.4.md:73-75` — the implementer note is stale: it still says
  `Pool.new()` "still defaults to `defaultPoolSize()`" and the wiring was "recorded here, not
  made", which f887aa39 did make (`src/stdlib/sync/pool.ts:265`).
- [nit] `ops/verifies/WP-5.2.4.md:4,6` — cites head 696630f6 and fix commit b7fdd56e, neither of
  which exists on `ai/phase-4-5` after the rebase; the fix-round commit is f887aa39.
- [nit] `src/stdlib/sync/threads.ts:120-123` with `src/cli.ts:1143` — `setThreadCount` silently
  drops a count outside 1..8, yet `runProgram` passes the *default* through it; on a host with
  more than 8 available CPUs `setThreadCount(16)` is ignored and a previously set flag value
  survives. Use an unchecked internal setter for the default.
- [nit] `src/cli.ts:1133` — a repeated option is last-wins: `-t 9 -t 4` exits 0 with count 4
  while `-t 4 -t 9` exits 2. Refuse a repeated `--threads`.
- [nit] `src/stdlib/sync/threads.ts:90-96` — `parseThreadCount` trims and accepts leading zeros
  (`-t " 5 "`, `-t 04` succeed) while `tests/cli/thread-flag.test.ts:117` lists `" 9 "` as
  refused (refused for the range, not the whitespace).
- [nit] `src/cli.ts:1141-1143` — the count is recorded before the source is read (`:1145`), so a
  run that fails with "cannot read" still mutates process-wide state.
- [nit] `tests/stdlib/sync/cores.test.ts:113-121` — asserts `Pool.new().size === defaultPoolSize()`
  with no argument; that now depends on process-global flag state (holds only because no test in
  that file calls `run()`).
- [nit] `tests/cli/thread-flag.test.ts:144` — `assert.match(USAGE, /-t <n>|--threads/)` is a bare
  alternation that passes if either fragment appears anywhere in USAGE.
- [nit] `src/stdlib/sync/threads.ts:64-68` and `src/stdlib/sync/pool.ts:113-117` — two separate
  `LockError` interfaces with different `kind` unions for the same std.sync error type.

## Scope check

In brief: `src/cli.ts`, `src/stdlib/sync/threads.ts` (new), `tests/cli/thread-flag.test.ts`
(new), one `CHANGELOG.md` line, `Pool.new` default (the one line the round-030 review named),
the brief's implementer note. No `docs/setu-plan/**` edit, no new dependency, no new E-code; the
deque (WP-5.2.2), cores (WP-5.2.3), pool body (WP-5.2.1), parallel matmul (WP-5.3.x) and the
WP-5.1.x primitives are untouched. The brief's open questions are answered in §8 (`-t` on `run`
only, long form `--threads`, hard range 1–8, "the API" is the parse plus the active count).

## Verifier block (quoted)

```
WP-5.2.4 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/cli/thread-flag.test.ts at 8fb16647 (b7fdd56e^, worktree, head test copied in)
          -> fail (as expected): npx tsc exit 0; node --test exit 1, 6 tests / 5 pass / 1 fail,
          `not ok 1 - thread flag: values 1 to 8 accepted`, error `-t 2 reaches the pool
          1 !== 2` (Pool.new() ignored the flag at the base commit)
  after:  tests/cli/thread-flag.test.ts at head 696630f6 -> pass (exit 0, 6 tests / 6 pass / 0 fail)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); run examples/hello.setu -t 1|4|8
          -> exit 0 (prints `green`); -t 0 -> exit 2 `setuc run: thread count 0 is outside 1 to 8`;
          -t 9 -> exit 2 `setuc run: thread count 9 is outside 1 to 8`; -t -1 / -t abc -> exit 2
          `not a whole number`; bare -t -> exit 2 `setuc run: option '-t' needs a value`;
          `run --help` line 8 `setuc run <file.setu> [-t <n>]`
  failed checks: none
```

(`ops/verifies/WP-5.2.4.md`, verified 2027-01-01 round 035.)

## Lane run

At head 1b8e811d: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/cli/thread-flag.test.js` -> 6 tests / 6 pass / 0 fail (with chunk.test.js: 10/10).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the prior review, the verify block and the
files at `ai/phase-4-5`, confirmed all four round-030 blockers are closed (Pool.new() defaults
to `activeThreadCount()`; the test asserts `pool.value.size === n`; the wording says available
CPU count; no import cycle), rebuilt and ran the suite (6/6), and returned **BLOCK** on the
child-process gap above (`src/cli.ts:1143` with `:375-378`, `:1167`). Its nits are folded in
above. Verdict folded in: BLOCK.
