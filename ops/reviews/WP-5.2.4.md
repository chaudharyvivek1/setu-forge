# WP-5.2.4 review

## Round 039 re-review — verdict: SHIP

- **Package:** WP-5.2.4 — Thread-count flag (stdlib-sync, phase 5, risk **high**)
- **Head:** `ai/phase-4-5` @ f945a8ae (gate ran at 0d99bbb6, `ops/verifies/WP-5.2.4.md`)
- **Reviewed:** 2027-01-02, round 039 review lane — re-review after the round-037 BLOCK and the
  round-039 fix round 3 (`764ea5e6 fix(cli): record the thread count only when -t was given and
  export it only then`), with a second reviewer pass (independent reviewer sub-agent, high-risk
  tier, `ops/ROADMAP-PHASE-4-5.md` `5.2 thread pool = high`)
- **Diff note:** `git diff main...ai/phase-4-5 -- src/cli.ts src/stdlib/sync/threads.ts` is the
  fix commit only (21 lines, 3 files with CHANGELOG) — `main` already carries the feature commit
  50da93be. This review is of the files as they stand at head f945a8ae.

### Verdict

**SHIP** — 0 blockers. Both round-037 blockers are closed.

- **Blocker 1 closed** (`src/cli.ts:1150-1156`): `resetThreadCount()` runs first, then
  `resolveThreadCount`/`setThreadCount` only when `parsed.options.get("threads") !== undefined`,
  so the CPU default is never recorded as `active` and a previous `-t` value no longer survives a
  flagless run. `src/stdlib/sync/threads.ts:147-150` adds `recordedThreadCount()` (`active`).
- **Blocker 2 closed** (`src/cli.ts:356-360`, `:387`): `envWithThreadCount()` exports
  `THREAD_COUNT_ENV` only when `recordedThreadCount()` is defined; a flagless run leaves the
  child's environment untouched and the child falls back to `threads.ts:132-137`/`defaultPoolSize()`.

### Findings (nits only — do not block)

- [nit] `src/cli.ts:1143-1150` — `resetThreadCount()` runs after the `parseArgs`/`singleFile`
  early returns (`:1143`, `:1145`), so a usage error leaves a previous run's recorded count in
  the process; `setThreadCount` (`:1155`) also precedes `readSource` (`:1158`), so
  `run missing.setu -t 3` still records 3. No child is spawned on those paths. Fix: move
  `resetThreadCount()` above `parseArgs`, or reset on those error paths.
- [nit] `src/cli.ts:355-356` — two adjacent JSDoc blocks: `/** The real filesystem and the real
  node binary. */` now sits above `envWithThreadCount` and `defaultIo` (`:362`) lost its doc
  comment. Fix: move the first comment back above `defaultIo`.
- [nit] `tests/cli/thread-flag.test.ts:152-167` — the only child-env test calls
  `setThreadCount(3)` directly, so it would pass with the old unconditional export too; nothing
  asserts that a flagless `run()` leaves `SETU_THREAD_COUNT` unset in the child (the exact
  round-037 blocker 2). Fix: add a flagless `run(["run","main.setu"], io)` case asserting the
  child prints `unset`.
- [nit] `src/stdlib/sync/threads.ts:87-89` — the `typeof raw !== "string"` guard is unreachable
  (parameter typed `string`; the other caller passes `String(count)` at `:124`) and its message
  says "missing" for a non-string. Carried over.
- [nit] `src/cli.ts:1150` — `runProgram` resets the process-global count at entry, so an API
  caller that did `setThreadCount(3)` and then calls `run(["run", "main.setu"], io)` with no `-t`
  loses the 3 (probe: `setThreadCount(3)` then a flagless `run([...])` -> `activeThreadCount()`
  1). The reset is the fix the round-037 review asked for; say so in the `threads.ts` header
  (`:36-40`) so the API contract is explicit.

### Scope check

In brief, nothing more: `src/cli.ts` (import swap at `:163`, `envWithThreadCount` at `:356-360`,
`runNode` env at `:387`, `resetThreadCount` + guarded resolve/set at `:1150-1156`),
`src/stdlib/sync/threads.ts` (`recordedThreadCount` at `:147-150`), plus the feature files
already on `main` (`src/cli.ts` option spec / usage / help, `threads.ts`, the 7-test
`tests/cli/thread-flag.test.ts`, one `CHANGELOG.md` line). No `docs/setu-plan/**` edit, no new
dependency, no commented-out code, no TODO, no new E-code. Out of scope and untouched: the pool
(WP-5.2.1), the deque (WP-5.2.2), the core default (WP-5.2.3), parallel matmul (WP-5.3.x), the
WP-5.1.x primitives, `src/runtime/scheduler.ts`.

### Verifier block (quoted)

```
WP-5.2.4 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/cli/thread-flag.test.ts at 3b330e09 (50da93be^, worktree, head test copied in)
          -> fail (as expected): npm run build (tsc) exit 2, first
          `tests/cli/thread-flag.test.ts(15,33): error TS2307: Cannot find module
          '../../src/stdlib/sync/cores.js' or its corresponding type declarations.`;
          node --test dist/tests/cli/thread-flag.test.js exit 1, `# tests 1 / # pass 0 /
          # fail 1`, `ERR_MODULE_NOT_FOUND` on `dist/src/stdlib/sync/cores.js`
  after:  tests/cli/thread-flag.test.ts at head 0d99bbb6 -> pass (exit 0,
          `# tests 7 / # pass 7 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); run /tmp/f.setu -t 1|4|8 ->
          exit 0, prints `3`; -t 0 -> exit 2 `setuc run: thread count 0 is outside 1 to 8`;
          -t 9 -> exit 2 `setuc run: thread count 9 is outside 1 to 8`; -t -1 -> exit 2
          `setuc run: thread count '-1' is not a whole number; expected a whole number from
          1 to 8`; -t abc -> exit 2 (same line, `'abc'`); bare -t -> exit 2
          `setuc run: option '-t' needs a value`; --help lists
          `setuc run <file.setu> [-t <n>]` and `-t <n> (long form --threads <n>)`
  failed checks: none
```

(`ops/verifies/WP-5.2.4.md`, verified 2027-01-02 round 039.)

### Lane run (independent checks at head f945a8ae)

`npm install` + `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/cli/thread-flag.test.js` -> 7 tests / 7 pass / 0 fail. Probe (one process, in-process
`run()` with a stubbed io): `run(["run","main.setu","-t","4"])` -> code 0, active 4, recorded 4;
then flagless `run(["run","main.setu"])` -> code 0, active 1 (= `defaultPoolSize()` on this
1-CPU host), recorded `undefined`; `setThreadCount(3)` then `-t 12` -> code 2, active 1,
recorded `undefined`; `-t 8` -> code 0, active 8, recorded 8. The >8-CPU path of round-037
blocker 1 cannot be reproduced on this 1-CPU host, but the code path that caused it (recording
`resolveThreadCount(undefined)`'s default) is gone.

### Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the prior BLOCK review, the fix patch and the
files at head, returned **SHIP** with 4 nits (reset ordering at `cli.ts:1143-1150`, the doubled
JSDoc at `cli.ts:355-356`, the missing flagless child-env test at `thread-flag.test.ts:152-167`,
the unreachable guard at `threads.ts:87-89`) and confirmed both blockers closed. Verdict folded
in: SHIP.

---

## Round 037 review (superseded) — verdict: BLOCK

**BLOCK** — 2 blockers, one root. The round-036 blocker (`-t N` never reached the child process)
is closed: `runNode` now passes `SETU_THREAD_COUNT` and the child reads it back. But the count
is still recorded unconditionally from `resolveThreadCount`, whose "no flag" answer is the CPU
default, so a host with more than 8 CPUs writes a value the flag itself refuses and the previous
`-t` value silently survives a later flagless run.

## Findings

- **[blocker] `src/stdlib/sync/threads.ts:125` with `src/cli.ts:1146`** — `setThreadCount`
  ignores any count `parseThreadCount` refuses (`if (parsed.tag === "ok") active = parsed.value;`
  `threads.ts:123-126`), and `cli.ts:1146` calls `setThreadCount(threads.value)` unconditionally
  with the result of `resolveThreadCount`, which on an absent flag is `ok(defaultPoolSize())`
  (`threads.ts:107-110`). On a host whose `defaultPoolSize()` exceeds 8 (a 12- or 16-logical-CPU
  machine is ordinary) the default is refused and `active` keeps whatever an earlier run set:
  `-t 3` then a flagless run in the same process leaves `activeThreadCount() === 3`, and 3 is
  what `runNode` (`cli.ts:381`) writes into the child's env. Reproduced at head 0d5d977a:
  `setThreadCount(3)` -> `activeThreadCount() === 3`; `setThreadCount(12)` -> still 3. That is a
  silent persistence of a previous flag, the class the brief's acceptance line forbids
  ("never a silent clamp"). The tests hide it because they call `resetThreadCount()` by hand
  (`thread-flag.test.ts:57, 87, 140-143`). Fix: record the count only when the flag was actually
  given — `const raw = parsed.options.get("threads"); if (raw !== undefined) setThreadCount(...)`
  — and clear the recorded count at the start of `runProgram` (`resetThreadCount()`).
- **[blocker] `src/cli.ts:381`** — `runNode` always writes
  `SETU_THREAD_COUNT: String(activeThreadCount())`, so a flagless `setuc run` hands the child a
  fabricated value (the parent's default), contradicting the module's own contract at
  `threads.ts:129-131` and `:139-142` ("undefined otherwise — the child then falls back to its
  own CPU-count default"); the `envThreadCount() === undefined` branch is dead on every CLI path.
  On a host with more than 8 CPUs the value written is out of the accepted 1..8 range, so the
  child's `parseThreadCount` refuses it (`threads.ts:132-137`) and only the identical fallback
  hides the error. Fix: export only when a flag was recorded (e.g. a
  `recordedThreadCount(): number | undefined`) and omit `SETU_THREAD_COUNT` when it is undefined.

Nits (do not block):

- [nit] `src/cli.ts:1146` — the process-global `setThreadCount` runs before `readSource`
  (`cli.ts:1148`), so `setuc run missing.setu -t 3` that fails to read the file still leaves the
  count recorded.
- [nit] `src/stdlib/sync/threads.ts:87-89` — the `typeof raw !== "string"` guard is unreachable
  (the parameter is typed `string`, the only other caller passes `String(count)` at `:124`) and
  its message says "thread count is missing" for a non-string.
- [nit] `src/stdlib/sync/threads.ts:90, 94` — the trim and `/^[0-9]+$/` accept `" 4 "` and `"05"`,
  while the header (`:26-28`) says the value is written in decimal digits and anything else is
  refused; the test's `" 9 "` case (`thread-flag.test.ts:121`) passes only because 9 is out of
  range. Say so in the doc or reject them.
- [nit] `src/stdlib/sync/threads.ts:64-68` — a second, hand-rolled `LockError` ("Same shape as
  `pool.ts`'s LockError") — import the one type rather than promise to keep them in step.
- [nit] `tests/cli/thread-flag.test.ts:152-167` — the only real-child test covers the
  flag-present case and calls `setThreadCount(3)` directly; no test asserts that a flagless run
  leaves the child's environment alone, and none drives `run() -> env -> child` end to end.
- [nit] `ops/briefs/WP-5.2.4.md:73-75` — the implementer note still says `Pool.new()` "still
  defaults to `defaultPoolSize()`"; at this head `pool.ts:278` defaults to `activeThreadCount()`
  and the test asserts it (`thread-flag.test.ts:67`). Stale note only; the wiring is correct.

## Scope check

In brief: `src/cli.ts` — the `short` field on `OptionSpec` and its match in `parseArgs`, the
`run` option spec `{ name: "threads", short: "t", takesValue: true }` (`:1136`), the resolve and
set (`:1144-1146`), the `runNode` env (`:381`), the usage line `setuc run <file.setu> [-t <n>]`
(`:195`) and the help paragraph (`:211-213`); `src/stdlib/sync/threads.ts` new —
`parseThreadCount`, `resolveThreadCount`, `setThreadCount`, `activeThreadCount`,
`resetThreadCount`, `MIN_THREAD_COUNT`/`MAX_THREAD_COUNT`, `THREAD_COUNT_ENV`;
`tests/cli/thread-flag.test.ts` new (the acceptance test "thread flag: values 1 to 8 accepted"
plus long form, default, refusal, API parse, help text, child-process test); `CHANGELOG.md` one
line. `-t -1` reaches `parseThreadCount` as an option value (the `parseArgs` value guard only
rejects `--`), so it is a usage error exit 2; bare `-t`, `0`, `9`, `abc`, `2.5`, `""` are refused
with `kind: "invalid"`, `code: "ELOCK"`, no throw, no clamp. No `docs/setu-plan/**` edit, no new
dependency, no commented-out code, no TODO. Out of brief and untouched: the pool (WP-5.2.1), the
work-stealing deque (WP-5.2.2), the core default (WP-5.2.3), parallel matmul (WP-5.3.x), the
WP-5.1.x primitives, `src/runtime/scheduler.ts`.

## Verifier block (quoted)

```
WP-5.2.4 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/cli/thread-flag.test.ts at 8215cb18 (47961ca6^, worktree, head test copied in)
          -> fail (as expected): npx tsc -p tsconfig.json exit 2, first
          `tests/cli/thread-flag.test.ts(20,3): error TS2305: Module
          '"../../src/stdlib/sync/threads.js"' has no exported member 'THREAD_COUNT_ENV'.`;
          node --test dist/tests/cli/thread-flag.test.js exit 1,
          `SyntaxError: The requested module '../../src/stdlib/sync/threads.js' does not
          provide an export named 'THREAD_COUNT_ENV'`, `# tests 1 / # pass 0 / # fail 1`
          (behavioural repro at the same base: setThreadCount(3) then
          defaultIo.runNode(module printing process.env.SETU_THREAD_COUNT ?? "unset") ->
          child stdout "unset", exit 0 — the count never crossed into the child process)
  after:  tests/cli/thread-flag.test.ts at head bd489d38 -> pass (exit 0,
          `# tests 7 / # pass 7 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); run examples/hello.setu -t 1
          and -t 8 -> exit 0 (prints `green` / `10` / `[1, 2, 3]`); -t 0 -> exit 2
          `setuc run: thread count 0 is outside 1 to 8`; -t 9 -> exit 2
          `setuc run: thread count 9 is outside 1 to 8`; -t abc -> exit 2
          `setuc run: thread count 'abc' is not a whole number; expected a whole number from
          1 to 8`; `run --help` line 8 `setuc run <file.setu> [-t <n>]` and line 25
  failed checks: none
```

(`ops/verifies/WP-5.2.4.md`, verified 2027-01-01 round 037.)

## Lane run

At head 0d5d977a: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/cli/thread-flag.test.js dist/tests/stdlib/sync/pool.test.js` -> 14 tests / 14 pass /
0 fail (7 + 7). Probe: `setThreadCount(3)` then `setThreadCount(12)` -> `activeThreadCount()`
still 3 (the 12-CPU flagless-run path).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief and the files at head, returned **BLOCK** on
`threads.ts:125` with `cli.ts:1146` (stale count survives a refused default) and `cli.ts:381`
(the env var is written even with no flag). This lane re-checked both at head 0d5d977a and
confirmed the first by probe; its remaining points are recorded above as nits. Verdict folded
in: BLOCK.
