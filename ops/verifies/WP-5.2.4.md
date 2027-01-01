# WP-5.2.4 verify

- **Package:** WP-5.2.4 — Thread-count flag (stdlib-sync, phase 5, risk high) — re-verify after fix round 1
- **Branch:** `ai/phase-4-5` @ 696630f6 (gate run here)
- **Implementing commits:** 2a165072 (`feat(sync): std.sync thread-count flag -t N on run`) and
  b7fdd56e (`fix(sync): the -t thread count sizes Pool.new(), and the help says available CPUs`);
  pre-change base 8fb16647 (b7fdd56e^)
- **Verified:** 2027-01-01, round 035, verify lane
- **Acceptance test:** `tests/cli/thread-flag.test.ts` — "thread flag: values 1 to 8 accepted" (6 cases)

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

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 696630f6

One sandbox call, wall clock 4 m 03 s, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines and
no `GATE FAILED`. Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent;
docs outside the plan consistent; docs site links; public site; HEAD authored as the owner;
ledger valid; tsc --noEmit; tsc build; node --test (2542 tests, 2534 pass, 0 fail, 8 skipped);
fleet owner check; fleet metrics; diagnostic style + the three catalogue sync checks;
real-program token benchmark; matmul scaling page (WP-5.3.4); determinism — byte-identical
rebuild 8f2638c73a23043cb691b6a8c23861ab9370beb13ec31bd388b168a8e0bfd67f.
(`npm install` had been run before the gate call.)

## Before / after evidence

- **Before:** worktree at 8fb16647 (b7fdd56e^) with the head's `tests/cli/thread-flag.test.ts`
  copied in. `npx tsc -p tsconfig.json --noEmit` -> exit 0 and `npx tsc -p tsconfig.json` ->
  exit 0 (threads.ts already exists at base; the fix round changed `src/stdlib/sync/pool.ts`).
  `node --test dist/tests/cli/thread-flag.test.js` -> exit 1, `# tests 6 / # pass 5 / # fail 1`,
  `not ok 1 - thread flag: values 1 to 8 accepted`, error `-t 2 reaches the pool` / `1 !== 2` —
  `Pool.new().size` stayed at the default instead of the flag's N.
- **After:** on ai/phase-4-5 @ 696630f6, `node --test dist/tests/cli/thread-flag.test.js` ->
  exit 0, `# tests 6 / # pass 6 / # fail 0`: "thread flag: values 1 to 8 accepted",
  "the long form --threads is the same option", "no flag means the available-CPU default",
  "a value outside 1 to 8, a non-number and a bare -t are refused", "the API parse returns a
  Result and never throws", "the help text lists the option".
- **Files:** fix round 1 touched `src/stdlib/sync/pool.ts` (default pool size = activeThreadCount()),
  `tests/cli/thread-flag.test.ts` (asserts `Pool.new().size === n`), help text / `threads.ts` docs
  / CHANGELOG wording (available CPU count). No new dependency, no new E-code,
  `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- `node dist/src/main.js run examples/hello.setu -t 1|4|8` -> exit 0, output `green`.
- `-t 0` / `-t 9` -> exit 2, `setuc run: thread count <n> is outside 1 to 8`; `-t -1` / `-t abc`
  -> exit 2, `not a whole number; expected a whole number from 1 to 8`; bare `-t` -> exit 2,
  `setuc run: option '-t' needs a value`.
- `node dist/src/main.js run --help` -> `setuc run <file.setu> [-t <n>]` and `-t <n> (long form --threads <n>)`.

## Scope check

- In brief: `src/cli.ts`, `src/stdlib/sync/threads.ts`, `tests/cli/thread-flag.test.ts`,
  `CHANGELOG.md`, plus the one-line pool wiring the fix round made in WP-5.2.1's file. No
  `docs/setu-plan/**` edit, no new dependency, no new E-code.

## Verdict

**verified** — gate green, fails-before (Pool.new() ignored -t, 1 !== 2) / passes-after proven,
CLI and help behave as the brief's acceptance line requires.
