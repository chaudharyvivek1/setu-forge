# WP-5.2.4 review

- **Package:** WP-5.2.4 — Thread-count flag (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` — implement commit 2a165072 (`src/cli.ts` +22/−, `src/stdlib/sync/threads.ts`
  new 133 lines, `tests/cli/thread-flag.test.ts` new 138 lines, `CHANGELOG.md` one line,
  `ops/briefs/WP-5.2.4.md` implementer note, `ops/ledger.json`)
- **Reviewed:** 2027-01-01, round 030, review lane, with a second reviewer pass (independent
  reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md:18` `5.2 thread pool = high`)
- **Diff note:** `git diff main...ai/phase-4-5` is cumulative and carries other packages
  (cores.ts, deque.ts, pool.ts, backends, …); this review is of 2a165072's files only.

## Verdict

**BLOCK** — 4 blockers.

## Findings

- [blocker] `src/stdlib/sync/threads.ts:126-128` (with `src/cli.ts:1143` and
  `src/stdlib/sync/pool.ts:236`) — **the flag never reaches the pool.** `setuc run prog.setu -t 4`
  only stores the number in a module-local `active` (`threads.ts:114`) via `setThreadCount`;
  nothing under `src/` ever reads `activeThreadCount()` (grep: the only non-test references to
  the module are the import at `src/cli.ts:163` and the calls at `src/cli.ts:1141-1143`), and
  `Pool.new(size: number = defaultPoolSize())` at `src/stdlib/sync/pool.ts:236` still ignores it.
  Reproduced: after `run(["run","main.setu","-t","2"])`, `Pool.new().size` is the host default,
  not 2 — the flag changes no behaviour a user can see. The brief's acceptance line is
  "`setuc run <fixture> -t N` … parses and hands N to the pool" (§4), and `pool.ts:75-77` lists
  "the pool size from a setting or flag (WP-5.2.4)" under "What is not here", so the wiring has
  no home: the acceptance line is unmet as written. The implementer note
  (`ops/briefs/WP-5.2.4.md:73-75`) records the one-line fix and leaves it undone. Fix: make the
  pool's default read the active count — `static new(size: number = activeThreadCount())` at
  `src/stdlib/sync/pool.ts:236` plus the import from `./threads.js` (WP-5.2.1 is needs-fix and
  its file is being repaired anyway, so take the line with its fix); if that truly cannot be done
  in this package, the acceptance line is unmet and the package goes back to the brief.
- [blocker] `tests/cli/thread-flag.test.ts:57` — the assertion labelled `` `-t ${n} reaches the pool` ``
  reads only that module variable (`activeThreadCount()`), which nothing consumes. It cannot
  fail while the brief's actual claim ("hands N to the pool") is false — the same vacuous-assertion
  pattern that blocked WP-5.2.3 (`ops/reviews/WP-5.2.3.md`) and WP-5.2.2. The test name
  "values 1 to 8 accepted" is proved; "handed to the pool" is not. Fix: after the wiring above,
  assert the pool's own size (`Pool.new()` with no argument → `pool.size === n`) and keep the
  `activeThreadCount()` check as the parse check only.
- [blocker] `src/cli.ts:211-213` (with `CHANGELOG.md:7` and `src/stdlib/sync/threads.ts:33-40`) —
  the user-facing help says `-t <n>` "sets the size of the std.sync thread pool" and the
  CHANGELOG line says it "sets the pool size". At this commit neither is true (finding 1).
  Documentation that promises an effect the code does not have is a correctness defect. Fix:
  land the wiring in the same commit, or word the help and the CHANGELOG as recording the count
  only.
- [blocker] `src/cli.ts:212-213` (also `src/stdlib/sync/threads.ts:31,106,125,130`,
  `src/cli.ts:1140`, `tests/cli/thread-flag.test.ts:74`, `CHANGELOG.md:7`) — "the pool is sized
  to the physical core count" is factually wrong: `defaultPoolSize()` returns
  `os.availableParallelism()`, a **logical / available** CPU count, as `cores.ts:22-32` itself
  states ("Node exposes no physical-core count: `os.cpus()` and `os.availableParallelism()` both
  report logical CPUs"). This is the mislabel WP-5.2.3 was blocked for, now repeated in the CLI
  help a user reads. Fix: say "available CPUs" (or take the corrected name/word from WP-5.2.3's
  fix) in the help text, the doc comments, the test title and the CHANGELOG line.

Nits (do not block):

- [nit] `src/cli.ts:1133` with `src/cli.ts:826-828` — a repeated option is last-wins:
  `setuc run main.setu -t 9 -t 4` exits 0 with count 4 (the bad `9` is silently discarded), while
  `-t 4 -t 9` exits 2. Refuse a repeated `--threads` (`options.has(spec.name)` → "given twice").
- [nit] `src/stdlib/sync/threads.ts:120-123` with `src/cli.ts:1143` — `setThreadCount` silently
  ignores a count outside 1..8, yet `runProgram` passes the *default* through it: on a host whose
  `defaultPoolSize()` is greater than 8 (16 logical CPUs is common) the no-flag
  `setThreadCount(16)` is dropped and a previously set flag value survives. Keep an internal
  unchecked setter for the default, or stop validating the default against the flag's 1..8 cap.
- [nit] `src/stdlib/sync/threads.ts:90-96` — `parseThreadCount` trims and accepts leading zeros,
  so `-t " 5 "` and `-t 04` both succeed while `tests/cli/thread-flag.test.ts:109` lists `" 9 "`
  as a refused input. Refuse whitespace/leading zeros or cover the accepted cases in the test.
- [nit] `src/cli.ts:1141-1143` — the count is recorded before the source is read
  (`src/cli.ts:1145`), so a run that fails with "cannot read" still mutates the process-wide
  count. Move `setThreadCount` after the read, or reset it on the error paths.

## What was verified

- At head 065a8909: `npx tsc -p tsconfig.json --noEmit` exit 0; `node --test
  dist/tests/cli/thread-flag.test.js` → `# tests 6 / # pass 6 / # fail 0`.
- The parse itself is sound and was exercised in-process: `-t 4` before and after the file,
  `-t=4`, `--threads=5`, `-t -1`, `-t abc`, `-t 2.5`, `-t ""`, a bare `-t`, `-t` followed by
  another option, an extra positional — every refusal is a `setuc run:` message with exit 2 via
  `usageError` (`src/cli.ts:855-857`), the program never runs, never a throw, never a clamp. The
  API `parseThreadCount` returns `{tag:"err", error:{kind:"invalid", code:"ELOCK"}}` for `0`, `9`,
  `-1`, `abc`, `""`, `2.5`, `1e1`, `Infinity`, `" 9 "`, `+4`, `4x` and never throws.
- `parseArgs` (`src/cli.ts:822-826`) adds only the one-letter `short` match on `OptionSpec.short`
  (`src/cli.ts:797`); no existing option spec sets `short`, so no other command changes.
- Determinism: no timestamp, no randomness, no map-order dependence; module-level `active`
  (`threads.ts:114`) is deterministic and reset by the tests. No new dependency (package.json
  untouched by 2a165072), no TODO/FIXME, no commented-out code, no new E-code.
- Second reviewer pass (high-risk tier): independent sub-agent over 2a165072's diff, the brief
  and the verify block; it returned **BLOCK** with the same pool-wiring, vacuous-assertion,
  help/CHANGELOG wording and physical-vs-logical findings, plus the nits recorded above.
  Caveat it raised: on a 1-CPU sandbox the "no flag means the default" assertions
  (`tests/cli/thread-flag.test.ts:79,99`) are weak — at `:99` a clamped `-t 9 → 8` would still
  satisfy `activeThreadCount() === defaultPoolSize()` there; the exit-2 assertion at `:96` is
  what actually carries it.

## Scope check

In brief: `src/cli.ts`, `src/stdlib/sync/threads.ts` (new), `tests/cli/thread-flag.test.ts`
(new), one `CHANGELOG.md` line, the brief's own implementer note. No `docs/setu-plan/**` edit
(`git diff --name-only 2a165072^ 2a165072 -- docs/` is empty), no new dependency, no new E-code;
`src/runtime/scheduler.ts` (WP-078) and `src/concurrency/check.ts` untouched. Out of brief and
untouched: the pool (WP-5.2.1), the deque (WP-5.2.2), cores.ts (WP-5.2.3), parallel matmul
(WP-5.3.x), the WP-5.1.x primitives. Brief's open questions are answered and recorded in §8
(`-t` on `run` only, long form `--threads`, hard range 1–8, "the API" is the parse plus the
active count). Note: 2a165072 also carries an `ops/ledger.json` hunk (WP-5.1.4 → needs-fix,
WP-5.2.2 → verified, `updated_at` moved backwards) — the verify lane restored WP-5.2.2 to
`needs-fix` in 26f3459c; not scored here.

## Verifier block (ops/verifies/WP-5.2.4.md, quoted)

```
WP-5.2.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/cli/thread-flag.test.ts -> fail (as expected) — `npx tsc -p tsconfig.json --noEmit` -> exit 2, `tests/cli/thread-flag.test.ts(21,8): error TS2307: Cannot find module '../../src/stdlib/sync/threads.js' or its corresponding type declarations.`; `node --test dist/tests/cli/thread-flag.test.js` -> exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/scratch/work/base-524/dist/src/stdlib/sync/threads.js'` (`# tests 1 / # pass 0 / # fail 1`)
  after:  tests/cli/thread-flag.test.ts -> pass (exit 0, `# tests 6 / # pass 6 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); `setuc run <fixture> -t 4` -> exit 0, prints 3; `-t 9` -> exit 2 `setuc run: thread count 9 is outside 1 to 8`; `-t 0` -> exit 2 `setuc run: thread count 0 is outside 1 to 8`; `run --help` lists `setuc run <file.setu> [-t <n>]`
  failed checks: none
```

The verify report's own scope note names the gap: "`Pool.new()` in `src/stdlib/sync/pool.ts`
still defaults to `defaultPoolSize()`, not `activeThreadCount()`, so the flag is parsed,
validated and held but does not yet size the pool itself." That is the blocker above.
