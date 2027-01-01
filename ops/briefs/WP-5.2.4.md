# Brief — WP-5.2.4: Thread-count flag

**Package:** WP-5.2.4 · area stdlib-sync · phase 5 · estimate 1 engineer-day · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.2.4.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/sync.md, cli.md, 04-backends/*.md, seed.

## 1. Goal
`-t N` on the CLI and in the API.

Branch mission (seed): "A pool sized to the physical core count that keeps threads alive between
tokens, with a work-stealing queue for uneven rows."
Seed dependencies: 5.1. Seed metric: Flag 1. Seed acceptance: "Values 1 to 8 accepted."

## 2. Spec quotes
- "| Effects | none |" and "| Error type | LockError |" — 03-stdlib/sync.md (At a glance)
- "Every function that can fail returns Result, never a panic." — sync.md (Acceptance checks)
- "Command-line parsing with typed options." Key API "Command, Option, parse_args, help" —
  docs/setu-plan/03-stdlib/cli.md; "| Effects | io |", "| Error type | CliError |"
- "parse_args is O(n) in the argument count."; "Generated help text comes from the option descriptions." — cli.md
- "Pool size is a manifest setting, not a code literal." — 03-stdlib/postgres.md (Notes): closest pool-sizing line, a different pool
- "| threads | worker threads |" — 04-backends/js.md, ts.md; "threading (GIL)" — py.md;
  "no" — lua.md, php.md; "std::thread" — rust.md, cpp.md
- "-t N on the CLI and in the API" / "Values 1 to 8 accepted." — the seed (goal, acceptance)

## 3. Files to touch
- `src/cli.ts` — the option spec on `run` (`USAGE` has `setuc run <file.setu>` and no `-t`; the
  parser is `OptionSpec` / `parseArgs`, src/cli.ts:804) plus the usage/help line; a bad value is
  the usage error, exit 2 (USAGE exit-code table), never a throw.
- `src/stdlib/sync/threads.ts` — new file: parse and validate the count; the default comes from
  `src/stdlib/sync/cores.ts` (WP-5.2.3). No `src/stdlib/sync/` directory exists on ai/phase-4-5
  yet (WP-5.2.1–5.2.3 are briefed, not implemented).
- `tests/cli/thread-flag.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/cli/thread-flag.test.ts` — "thread flag: values 1 to 8 accepted": `setuc run <fixture> -t N`
for N = 1..8 parses and hands N to the pool; `-t 0`, `-t 9`, `-t -1`, `-t abc` and a bare `-t`
are refused (exit 2 usage error, or a LockError Result from the API parse — never a throw, never
a silent clamp); the help text lists the option. Fails before (unknown option, exit 2), passes
after. Metric: Flag 1.

## 5. Diagnostics
None new. A bad value is the CLI usage error (exit 2) or a LockError Result (sync.md At a glance); no E-code — the count is a runtime value.

## 6. Out of scope
The pool and its submit/shutdown (WP-5.2.1), the work-stealing deque (WP-5.2.2), the physical
core default (WP-5.2.3), parallel matmul (WP-5.3.x), any manifest setting, the WP-5.1.x
primitives, the agent scheduler `src/runtime/scheduler.ts` (WP-078), any plan document.

## 7. Open questions
- No plan page exists for this package; "-t N on the CLI and in the API" plus "Values 1 to 8
  accepted" is the spec we have. Recorded, not answered.
- Which command takes `-t` — `run` only, or `build` and `conformance` too? USAGE names none.
- Is 8 a hard cap — is 9 a usage error, a LockError Result, or clamped? Long form `--threads`,
  or an env var? cli.md fixes neither.
- What is "the API" — a Pool constructor option (WP-5.2.1), a runtime config, or a public parse function?
  Does `-t` override the WP-5.2.3 physical-core default, and where is the value kept?
- Backends with "| threads | no |" (lua.md, php.md): accept and ignore, default 1, or an error?
- **Size:** 1 engineer-day — fits one cycle; the CLI-vs-API ambiguity is what changes the files.

## 8. Implementer note (round 030)

- Files touched: `src/cli.ts` (the `short` field on `OptionSpec` and its match in `parseArgs`, the
  `run` option spec `{ name: "threads", short: "t", takesValue: true }`, the resolve + set in
  `runProgram`, the usage line `setuc run <file.setu> [-t <n>]` and the `run` help paragraph),
  `src/stdlib/sync/threads.ts` (new), `tests/cli/thread-flag.test.ts` (new), `CHANGELOG.md`.
- Open questions answered the only way the brief allowed: `-t` is on `run` only; the long form is
  `--threads`; 1 to 8 is a hard range (9 is refused, never clamped); "the API" is the parse
  functions in `src/stdlib/sync/threads.ts` (`parseThreadCount`, `resolveThreadCount`) and the
  active count (`setThreadCount`, `activeThreadCount`, `resetThreadCount`), which falls back to
  `defaultPoolSize()` when no flag is given.
- Follow-up, not done here (out of the brief's file list): `Pool.new()` in `src/stdlib/sync/pool.ts`
  still defaults to `defaultPoolSize()`. Wiring that default to `activeThreadCount()` so the flag
  sizes the pool itself is a one-line change in WP-5.2.1's file — recorded here, not made.
- Backends with "| threads | no |" (lua.md, php.md) are untouched: the flag is a CLI/runtime
  count, not a backend emission.
