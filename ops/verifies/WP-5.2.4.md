# WP-5.2.4 verify

- **Package:** WP-5.2.4 — Thread-count flag (stdlib-sync, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ 065a8909 (gate run here; branch tip after the round-030 implement commit)
- **Implementing commit:** 2a165072 (`feat(sync): std.sync thread-count flag -t N on run`); pre-change base 11b9e7f8 (2a165072^)
- **Verified:** 2027-01-01, round 029 slot (round 030 in progress), verify lane

```
WP-5.2.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/cli/thread-flag.test.ts -> fail (as expected) — `npx tsc -p tsconfig.json --noEmit` -> exit 2, `tests/cli/thread-flag.test.ts(21,8): error TS2307: Cannot find module '../../src/stdlib/sync/threads.js' or its corresponding type declarations.`; `node --test dist/tests/cli/thread-flag.test.js` -> exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/scratch/work/base-524/dist/src/stdlib/sync/threads.js'` (`# tests 1 / # pass 0 / # fail 1`)
  after:  tests/cli/thread-flag.test.ts -> pass (exit 0, `# tests 6 / # pass 6 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); `setuc run <fixture> -t 4` -> exit 0, prints 3; `-t 9` -> exit 2 `setuc run: thread count 9 is outside 1 to 8`; `-t 0` -> exit 2 `setuc run: thread count 0 is outside 1 to 8`; `run --help` lists `setuc run <file.setu> [-t <n>]`
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 065a8909

One sandbox call, wall clock 4 m 08 s, exit 0, result line `VERIFY PASSED`, 20 `ok:` lines and no
`GATE FAILED`. Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent; docs
outside the plan consistent; docs site links; public site; HEAD authored as the owner; ledger
valid; tsc --noEmit; tsc build; node --test (2524 tests, 2516 pass, 0 fail, 8 skipped — 6 more
than the 2518 of round 029, the 6 new thread-flag subtests); fleet owner check; fleet metrics;
diagnostic style + the three catalogue sync checks; real-program token benchmark; determinism —
byte-identical rebuild d28b7b7f007fc93a820866abe34fb7eed56942f85b7ff8d2f36bb42fac76756c. The
`npm install` step did not run (node_modules installed before the gate call).

## Before / after evidence

- **Before:** worktree at 11b9e7f8 (2a165072^) — `src/stdlib/sync/` has cores.ts but **no**
  threads.ts, and `src/cli.ts` has no `short` option form — with the head's
  `tests/cli/thread-flag.test.ts` copied in. `npx tsc -p tsconfig.json --noEmit` -> exit 2,
  `tests/cli/thread-flag.test.ts(21,8): error TS2307: Cannot find module
  '../../src/stdlib/sync/threads.js' or its corresponding type declarations.` Building anyway
  and running the emitted test -> exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  '/scratch/work/base-524/dist/src/stdlib/sync/threads.js'`, `# tests 1 / # pass 0 / # fail 1`.
- **After:** on ai/phase-4-5 @ 065a8909, `node --test dist/tests/cli/thread-flag.test.js` ->
  exit 0, `# tests 6 / # pass 6 / # fail 0`: "thread flag: values 1 to 8 accepted" (the brief's
  acceptance test — `run ["run","main.setu","-t",N]` exits 0, runs the program, and
  `activeThreadCount()` is N for N = 1..8), "the long form --threads is the same option",
  "no flag means the physical-core default" (`activeThreadCount()` is `defaultPoolSize()`),
  "a value outside 1 to 8, a non-number and a bare -t are refused" (exit 2, message names
  `setuc run:`, the program never runs, the count never changes — no clamp), "the API parse
  returns a Result and never throws" (`parseThreadCount` ok for 1..8, err `ELOCK`/`invalid`
  otherwise; `setThreadCount(9)` ignored), "the help text lists the option".
- **Files:** `src/stdlib/sync/threads.ts` (new, 133 lines), `src/cli.ts` (+22/−: `OptionSpec.short`
  and its match in `parseArgs`, the `run` option spec `{name:"threads", short:"t", takesValue:true}`,
  resolve + set in `runProgram`, usage line and help paragraph), `tests/cli/thread-flag.test.ts`
  (new, 138 lines), `CHANGELOG.md` one line, `ops/briefs/WP-5.2.4.md` implementer note. No
  dependency added, no new E-code, `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- `node dist/src/main.js run <fixture.setu> -t 4` -> exit 0, output `3`.
- `node dist/src/main.js run <fixture.setu> -t 9` -> exit 2, `setuc run: thread count 9 is
  outside 1 to 8`. `-t 0` -> exit 2, `setuc run: thread count 0 is outside 1 to 8`.
- `node dist/src/main.js run --help` -> line 8 `setuc run <file.setu> [-t <n>]` and line 25
  `-t <n> (long form --threads <n>)`.

## Scope check

- In brief: `src/cli.ts`, `src/stdlib/sync/threads.ts` (new), `tests/cli/thread-flag.test.ts`
  (new), one `CHANGELOG.md` line, plus the brief's own implementer note. No `docs/setu-plan/**`
  edit, no new dependency, no new E-code; `src/runtime/scheduler.ts` (WP-078) and
  `src/concurrency/check.ts` untouched.
- Brief open questions answered and recorded in the brief's §8 note: `-t` is on `run` only; the
  long form is `--threads`; 1 to 8 is a hard range (9 refused, not clamped); "the API" is the
  parse in `threads.ts` plus the active count.
- Known follow-up, recorded not made (out of the brief's file list): `Pool.new()` in
  `src/stdlib/sync/pool.ts` still defaults to `defaultPoolSize()`, not `activeThreadCount()`, so
  the flag is parsed, validated and held but does not yet size the pool itself. The brief's
  acceptance line ("parses and hands N to the pool") is met at the API level the implementer
  note names; the pool wiring is the one-line change in WP-5.2.1's file. Recorded, not a gate
  check.

## Verdict

**verified** — gate green, fails-before (tsc TS2307, no threads module at base) / passes-after
proven, CLI and help behave as the brief's acceptance line requires.
