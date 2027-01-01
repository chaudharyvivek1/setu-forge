# WP-5.2.4 review

- **Package:** WP-5.2.4 — Thread-count flag (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 0d5d977a — `src/stdlib/sync/threads.ts` (new, 150 lines),
  `src/cli.ts` (option spec, `runNode` env, usage/help), `tests/cli/thread-flag.test.ts` (7
  tests), `CHANGELOG.md` one line
- **Reviewed:** 2027-01-01, round 037, review lane — re-review after the round-036 BLOCK and the
  round-037 bug-fix round 2 (fix carried in 47961ca6), with a second reviewer pass (independent
  reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md` `5.2 thread pool = high`)
- **Diff note:** `git diff main...ai/phase-4-5` shows no hunk for `src/cli.ts`,
  `src/stdlib/sync/threads.ts` or its test — `main` (a1439e97) carries the same bytes (they land
  in 47961ca6). This review is of the files as they stand at head 0d5d977a.

## Verdict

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
