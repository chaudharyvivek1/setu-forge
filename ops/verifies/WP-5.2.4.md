# WP-5.2.4 verify

- **Package:** WP-5.2.4 — Thread-count flag (stdlib-sync, phase 5, risk high) — re-verify after
  fix round 3
- **Branch:** `ai/phase-4-5` @ 0d99bbb6 (gate run here)
- **Implementing commits:** the feature is carried in 50da93be (`feat(numeric): Row split`,
  round 34 — `src/cli.ts` `short` option + `-t`/`--threads` on `run`,
  `src/stdlib/sync/threads.ts`, `tests/cli/thread-flag.test.ts`); fix round 3: 764ea5e6
  (`fix(cli): record the thread count only when -t was given and export it only then`).
  Pre-change base: 3b330e09 (50da93be^, no `src/stdlib/sync/threads.ts`, no `cores.ts`).
- **Verified:** 2027-01-02, round 039 (`python3 tools/cycle.py round` -> 39), verify lane
- **Acceptance test:** `tests/cli/thread-flag.test.ts` — "thread flag: values 1 to 8 accepted" (7 cases)

```
WP-5.2.4 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/cli/thread-flag.test.ts at 3b330e09 (50da93be^, worktree, head test copied in)
          -> fail (as expected): npm run build (tsc) exit 2, first
          `tests/cli/thread-flag.test.ts(15,33): error TS2307: Cannot find module
          '../../src/stdlib/sync/cores.js' or its corresponding type declarations.`;
          node --test dist/tests/cli/thread-flag.test.js exit 1, `# tests 1 / # pass 0 /
          # fail 1`, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
          '/scratch/work/wt-524/dist/src/stdlib/sync/cores.js' imported from
          /scratch/work/wt-524/dist/tests/cli/thread-flag.test.js`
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

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 0d99bbb6

Wall clock ~4 m, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines, no `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the
plan consistent; docs site links; public site; HEAD authored as the owner; ledger valid;
tsc --noEmit; tsc build; node --test (2546 tests, 2538 pass, 0 fail, 8 skipped); fleet owner
check; fleet metrics; diagnostic style + the three catalogue sync checks; real-program token
benchmark; matmul scaling page (WP-5.3.4); determinism — byte-identical rebuild
`5d10d376d2dc1048932b8dad4bb130658e1f7d4b95e95d45e6479aab7e0cdfd9`.
(`npm install` was run in this clone — node_modules was not present.)

## Before / after evidence

- **Before:** detached worktree at 3b330e09 (50da93be^) with the head's
  `tests/cli/thread-flag.test.ts` copied in: `npm run build` (tsc) exit 2, first
  `tests/cli/thread-flag.test.ts(15,33): error TS2307: Cannot find module
  '../../src/stdlib/sync/cores.js'`; `node --test dist/tests/cli/thread-flag.test.js` exit 1,
  `# tests 1 / # pass 0 / # fail 1`, `ERR_MODULE_NOT_FOUND` on `dist/src/stdlib/sync/cores.js`
  — the option, the module and the cores default do not exist at the base.
- **After:** on ai/phase-4-5 @ 0d99bbb6, `node --test dist/tests/cli/thread-flag.test.js` ->
  exit 0, `# tests 7 / # pass 7 / # fail 0`: `ok 1 - thread flag: values 1 to 8 accepted`,
  `ok 2 - the long form --threads is the same option`, `ok 3 - no flag means the
  available-CPU default`, `ok 4 - a value outside 1 to 8, a non-number and a bare -t are
  refused`, `ok 5 - the API parse returns a Result and never throws`, `ok 6 - the help text
  lists the option`, `ok 7 - -t N reaches the child process the program runs in`.
- **Fix round 3 checked by running it** (one process, in-process API): `run(["run","main.setu",
  "-t","4"])` -> code 0, `activeThreadCount()` 4, `recordedThreadCount()` 4; then a flagless
  `run(["run","main.setu"])` -> code 0, `activeThreadCount()` 1 (= `defaultPoolSize()`),
  `recordedThreadCount()` undefined — the flagless run neither keeps the previous count nor
  exports a fabricated `SETU_THREAD_COUNT` (764ea5e6: `resetThreadCount()` at the top of
  `runProgram`, `envWithThreadCount()` exports only a recorded count).
- **Files:** `src/cli.ts`, `src/stdlib/sync/threads.ts`, `tests/cli/thread-flag.test.ts`,
  `CHANGELOG.md`. No `docs/setu-plan/**` edit, no new dependency, no new E-code.

## Scope check

- In brief: `src/cli.ts`, `src/stdlib/sync/threads.ts`, `tests/cli/thread-flag.test.ts`,
  `CHANGELOG.md`. `-t` is on `run` only; 1..8 is a hard range, a bad value is the usage error
  (exit 2), never a throw, never a clamp; `Pool.new()` defaults to `activeThreadCount()`.
- `docs/setu-plan/**` untouched.

## Verdict

**verified** — gate green (22 of 22), fails-before / passes-after proven, fix round 3 behaves as
its note says, CLI and help match the brief's acceptance line.
