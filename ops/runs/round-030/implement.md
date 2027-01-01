# implement — round 030

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.2.4
(Thread-count flag) and WP-5.3.1 (Row split). Both are in the high-risk tier (5.2, 5.3), so one
package per run: WP-5.2.4 is this run's package only; WP-5.3.1 and the rest are left for the
next runs.

## WP-5.2.4 — Thread-count flag (stdlib-sync)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 30)
- commit: `2a165072` on `ai/phase-4-5` (`feat(sync): std.sync thread-count flag -t N on run` +
  `WP: WP-5.2.4`); the ledger and this report in the `chore(ledger)` commit that follows it.
  The commit was rebased onto the branch's then-current tip (`11b9e7f8`, after the 5.1.4 and
  C++ channel commits) — `ops/ledger.json` conflicted and the upstream copy was taken, so the
  `in-progress` write of this run is not in history; the status move to `implemented` is.
- files changed:
  - `src/stdlib/sync/threads.ts` (new) — the count: `parseThreadCount(raw)` -> `Result<number,
    LockError>` (a whole number 1 to 8 in decimal digits; `0`, `9`, `-1`, `2.5`, `abc`, `1e1`,
    the empty string are an `invalid` LockError Result, never a throw and never a clamp),
    `resolveThreadCount(flag?)` (the flag's value, or the physical-core default of WP-5.2.3 via
    `defaultPoolSize()` when there is no flag), `setThreadCount` / `activeThreadCount` /
    `resetThreadCount` (the count held for the process, `activeThreadCount()` falling back to
    the core default), `MIN_THREAD_COUNT = 1`, `MAX_THREAD_COUNT = 8`.
  - `src/cli.ts` — `OptionSpec.short?: string` and its match in `parseArgs` (so a one-letter
    form works: `-t N`, `-t=N`), the `run` option spec `{ name: "threads", short: "t",
    takesValue: true }`, the resolve + set in `runProgram` (a bad value is
    `usageError` — exit 2, never a throw), the usage line `setuc run <file.setu> [-t <n>]` and
    the `run` help paragraph naming `-t <n>` / `--threads <n>` and the 1 to 8 range.
  - `tests/cli/thread-flag.test.ts` (new) — the acceptance test, 6 subtests:
    1. "thread flag: values 1 to 8 accepted" — `setuc run <fixture> -t N` for N = 1..8 exits 0,
       runs the program, and `activeThreadCount()` is N;
    2. "the long form --threads is the same option" — `--threads 3` and `--threads=5`;
    3. "no flag means the physical-core default" — `activeThreadCount()` is `defaultPoolSize()`;
    4. "a value outside 1 to 8, a non-number and a bare -t are refused" — `-t 0`, `-t 9`,
       `-t -1`, `-t abc`, `-t 2.5`, `-t ""`, a bare `-t` and `--threads 9` are exit 2, the
       message names `setuc run:`, the program never runs and the count never changes;
    5. "the API parse returns a Result and never throws" — `parseThreadCount` ok for 1..8, err
       (`code: "ELOCK"`, `kind: "invalid"`) for the refused values, `resolveThreadCount(undefined)`
       is `defaultPoolSize()`, `setThreadCount(9)` is ignored;
    6. "the help text lists the option" — `USAGE` names `-t` on the `run` line and the option.
  - `CHANGELOG.md` — one line for the package.
  - `ops/briefs/WP-5.2.4.md` — an implementer note (files touched, the open questions answered,
    the follow-up below). Not a plan document; `docs/setu-plan/**` untouched.
- brief open questions, answered as the brief allowed: `-t` is on `run` only; the long form is
  `--threads`; 1 to 8 is a hard range (9 is refused, not clamped); "the API" is the parse in
  `src/stdlib/sync/threads.ts` plus the active count it holds.
- follow-up recorded, not done (outside the brief's file list): `Pool.new()` in
  `src/stdlib/sync/pool.ts` still defaults to `defaultPoolSize()`. Wiring that default to
  `activeThreadCount()` — so the flag sizes the pool itself — is a one-line change in
  WP-5.2.1's file. The flag is validated, resolved and held for the run here; the pool's own
  default is unchanged.

### Test, before and after

- before (module absent): `npx tsc --noEmit` — `tests/cli/thread-flag.test.ts(21,8): error
  TS2307: Cannot find module '../../src/stdlib/sync/threads.js' or its corresponding type
  declarations.`
- after: `npm run build && node --test dist/tests/cli/thread-flag.test.js` — 6 subtests, 6
  pass, 0 fail. Full `npm run test` — 2521 tests, 2513 pass, 0 fail, 8 skipped.

### Gate

`bash tools/verify.sh` was run on the branch with this change and exited **0** — VERIFY PASSED,
every step `ok:`, including the tests step (2521 tests, 0 fail) and the determinism step
(byte-identical rebuild, `ac70bcdd60db8f0a3bc882b3b7e4f7fe8c4f27499cb9d70abef3b61c19265b18`
both times). That run was on the commit before the rebase onto `11b9e7f8` (`2a8f5a18`, same
file content).

After the rebase (`2a165072`) the gate was started again on the rebased tip. The sandbox
connection dropped repeatedly during this run (a dropped call kills its process group), and one
attempt had two verify scripts racing each other (`rm -rf dist` from one while the other built),
which produced spurious `GATE FAILED` lines for the post-test steps; those runs were stopped and
the gate re-run alone. The verify lane should re-run `bash tools/verify.sh` on `2a165072` where
a call can run to the end: the rebase changed only the base (upstream 5.1.4 and C++ channel
commits), not this package's files.

### Notes for the review lane

- `parseArgs` gained an optional one-letter form (`OptionSpec.short`); no existing option sets
  it, so every other command parses exactly as before.
- The thread count is a CLI/runtime value; backends with "| threads | no |" (lua.md, php.md)
  are untouched, and no diagnostic code is added (the brief: "no E-code — the count is a runtime
  value").
- `tests/cli/thread-flag.test.ts` imports `defaultPoolSize` from `cores.ts` for the default
  assertions (WP-5.2.3, on the branch).
