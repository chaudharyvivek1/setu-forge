# WP-5.1.4 verify

- **Package:** WP-5.1.4 — Backend emit (stdlib-sync, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ a3a357c4 (gate run here)
- **Implementing commit:** 7d9e8d7e (base 6e8f44ab), round 027; fix round 1: db286072
  (pre-fix base 560ad13c), round 028
- **Verified:** 2027-01-01, round 034, verify lane — re-verify at head after the round-032
  ledger restore (`d13dcce7`)

```
WP-5.1.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/backend/rust-threads.test.ts + tests/backend/cpp-threads.test.ts
          at 560ad13c (db286072^, worktree, the two head test files + tests/fixtures/sync-threads
          copied from head) -> fail (as expected): npx tsc -p tsconfig.json exit 2,
          `tests/backend/cpp-threads.test.ts(104,3): error TS2724: '"../../src/backend/cpp/runtime.js"'
          has no exported member named 'cppRuntimeSource'`,
          `tests/backend/rust-threads.test.ts(107,3): error TS2724: '"../../src/backend/rust/runtime.js"'
          has no exported member named 'rustRuntimeSource'`;
          node --test exit 1, `# tests 2 / # pass 0 / # fail 2`, `not ok 1 - .../cpp-threads.test.js`,
          `not ok 2 - .../rust-threads.test.js`
  after:  same two files at head a3a357c4 -> exit 0
          (rust: `# tests 21 / # pass 20 / # fail 0 / # skipped 1`;
           cpp:  `# tests 22 / # pass 21 / # fail 0 / # skipped 1` — the compile-and-run subtest
           skips on both: no rustc / g++ on PATH, never passed silently)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ a3a357c4

Wall clock 4 m 01 s, exit 0, result line `VERIFY PASSED`, 20 `ok:` lines, no `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the
plan consistent; docs site links; public site; HEAD authored as the owner; ledger valid;
tsc --noEmit; tsc build; node --test (2538 tests, 2530 pass, 0 fail, 8 skipped); fleet owner
check; fleet metrics; diagnostic style + the three catalogue sync checks; real-program token
benchmark; determinism — byte-identical rebuild
d9f9f9504d5a73d89480bb50239ea600552fd11c3d9a185dab98ff724edb739e.

## Before / after evidence

- **Before:** detached worktree at 560ad13c (db286072^) with the head's
  `tests/backend/rust-threads.test.ts`, `tests/backend/cpp-threads.test.ts` and
  `tests/fixtures/sync-threads/` copied in. `npx tsc -p tsconfig.json` -> exit 2, 2 errors
  (TS2724 on `rustRuntimeSource` and `cppRuntimeSource`); `node --test` -> exit 1,
  `# tests 2 / # pass 0 / # fail 2`. The runtime-source helpers the round-028 fix added
  (`rustRuntimeSource`, `cppRuntimeSource`) are what the head tests name.
- **After:** on ai/phase-4-5 @ a3a357c4, `node --test dist/tests/backend/rust-threads.test.js
  dist/tests/backend/cpp-threads.test.js` -> exit 0: rust 21 tests / 20 pass / 0 fail / 1 skipped,
  cpp 22 tests / 21 pass / 0 fail / 1 skipped. The suites cover the brief's acceptance line
  ("same program runs on both"): one fixture emitted by `emitRustModule` and `emitCppModule`,
  the emitted text names `std::thread`, the emitted output passes the suite's structural check
  (the repo has no Rust/C++ parser, so the brief's "re-parse with the target's own parser" is a
  structural check, as the test header states), the std.sync mapping
  table is complete and every helper it names is one the shim defines, the Send limit is E9102
  naming the target, and the shim is spliced only for std.sync modules. Note: the test titles
  are "rust threads: …" / "cpp threads: …" (emitter, concurrency mapping, Send limit, shim
  splice), not the brief's literal title "backend emit: same program runs on both" — the
  acceptance line is the suite's stated subject.
- **Fix round 1 at head:** the round-028 fix (db286072) is present: the C++ channel capacity 0
  rendezvous (`04-rendezvous.setu` fixture) and the std.sync helpers on the `runtime: none`
  path ("a std.sync module emitted with runtime: none records the helpers it needs").

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- The brief names no CLI command.

## Scope check

- Out of scope, untouched: the std.sync module (WP-5.1.1–5.1.3), the thread pool (WP-5.2.x),
  parallel matmul (WP-5.3.x), the concurrency checker `src/concurrency/check.ts`, any plan
  document under `docs/setu-plan/**`.

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
