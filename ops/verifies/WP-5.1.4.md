# WP-5.1.4 verify

- **Package:** WP-5.1.4 — Backend emit (stdlib-sync, phase 5)
- **Branch:** `ai/phase-4-5` (shared branch, head e6f43c75)
- **Implementing commit:** 978cb8a0 (base 2c223706) — round 027
- **Verified:** 2027-01-01, round 027, verify lane

```
WP-5.1.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/backend/rust-threads.test.ts + tests/backend/cpp-threads.test.ts
          at base 2c223706 (worktree, the two test files + tests/fixtures/sync-threads
          copied from 978cb8a0) -> fail (as expected):
          tsc exit 2 — `tests/backend/rust-threads.test.ts(99,8): error TS2307: Cannot find
          module '../../src/backend/rust/concurrency.js'`,
          `TS2305: Module '"../../src/backend/rust/runtime.js"' has no exported member
          'RUST_CONCURRENCY_SOURCE'` (and the same two errors on the C++ side);
          node --test exit 1 — `# tests 2 / # pass 0 / # fail 2`, first failure
          `not ok 2 - .../dist/tests/backend/rust-threads.test.js` —
          `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
          '.../dist/src/backend/rust/concurrency.js'`
  after:  same two files at head e6f43c75 -> exit 0,
          `# tests 40 / # pass 38 / # fail 0 / # skipped 2` (the two compile-and-run
          subtests skip: no rustc / g++ on PATH — never passed silently)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ e6f43c75

Exit 0, result line `VERIFY PASSED`, 20 of 20 checks ok, 0 `GATE FAILED` lines: node >= 20
(v20.20.2); registry in sync with the plan docs; docs/setu-plan internally consistent; docs
outside the plan consistent; docs site links; public site; HEAD authored as the owner (Vivek
Chaudhary <vivekchaudhary.b@gmail.com>); ledger valid (190 entries, 0 missing, 0 invalid
status); tsc --noEmit; tsc build; node --test (2502 tests, 2494 pass, 8 skipped, 0 fail, 0
cancelled); fleet owner check; fleet metrics; diagnostic style + the three catalogue sync
checks; real-program token benchmark; determinism — byte-identical rebuild
6cfb63d38a637bba2cd6a791306f7c364f892e074e6f87dba6d42c40f7b09598.

The gate's `node --test` run includes the acceptance tests:
`ok 132 - cpp threads: the fixture inventory`, `ok 133 - cpp threads: emitter`,
`ok 134 - cpp threads: the concurrency mapping`, `ok 135 - cpp threads: an unmapped method is
still reported`, `ok 136 - cpp threads: the shim splice`; `ok 377 - rust threads: the fixture
inventory`, `ok 378 - rust threads: emitter`, `ok 379 - rust threads: the concurrency
mapping`, `ok 380 - rust threads: the Send limit is reported, not faked`, `ok 381 - rust
threads: the shim splice`.

## Before / after evidence

- **Before:** detached worktree at 2c223706 (978cb8a0^), `tests/backend/rust-threads.test.ts`,
  `tests/backend/cpp-threads.test.ts` and `tests/fixtures/sync-threads/*` copied from 978cb8a0.
  `npx tsc -p tsconfig.json` -> exit 2, 8 errors, all in the two new test files:
  `TS2307: Cannot find module '../../src/backend/rust/concurrency.js'`,
  `TS2305: Module '"../../src/backend/rust/runtime.js"' has no exported member
  'RUST_CONCURRENCY_SOURCE'`, and the C++ equivalents
  (`'../../src/backend/cpp/concurrency.js'`, `'CPP_CONCURRENCY_SOURCE'`,
  `'CPP_CONCURRENCY_HEADERS'`). The emitted `dist/tests/backend/*-threads.test.js` were run:
  `node --test dist/tests/backend/rust-threads.test.js dist/tests/backend/cpp-threads.test.js`
  -> exit 1, `# tests 2 / # pass 0 / # fail 2`:
  - `not ok 1 - .../dist/tests/backend/cpp-threads.test.js` — ERR_MODULE_NOT_FOUND
    (`dist/src/backend/cpp/concurrency.js`);
  - `not ok 2 - .../dist/tests/backend/rust-threads.test.js` — ERR_MODULE_NOT_FOUND
    (`dist/src/backend/rust/concurrency.js`).
  Both new test files are red at the base.
- **After:** on ai/phase-4-5 @ e6f43c75, `node --test
  dist/tests/backend/rust-threads.test.js dist/tests/backend/cpp-threads.test.js` -> exit 0,
  `# tests 40 / # pass 38 / # fail 0 / # skipped 2`:
  - `cpp threads: emitter` — the emitted C++ contains the expected text, emits no diagnostic,
    names the `std::thread` and `std::mutex` primitives, is structurally sound;
  - `rust threads: emitter` — the emitted Rust contains the expected text, emits no
    diagnostic, is structurally sound;
  - `cpp threads: the concurrency mapping` / `rust threads: the concurrency mapping` — every
    std.sync member maps to its emitted form;
  - `cpp threads: an unmapped method is still reported`;
  - `rust threads: the Send limit is reported, not faked` — a closure argument to
    `Thread.spawn` is E9102 naming the target;
  - `cpp threads: the shim splice` / `rust threads: the shim splice` — the concurrency shim
    is spliced only when the module uses std.sync (byte-identical text otherwise);
  - the two compile-and-run subtests (`the emitted Rust compiles with rustc and prints the
    expected output # SKIP no rustc on PATH`, C++ `g++` likewise) are skipped because neither
    toolchain is on PATH — skipped, not passed.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- 978cb8a0 touches `src/backend/rust/concurrency.ts`, `src/backend/cpp/concurrency.ts` (new
  mapping tables), `src/backend/rust/{emit,runtime}.ts`,
  `src/backend/cpp/{emit,runtime}.ts`, `tests/backend/{rust,cpp}-threads.test.ts`,
  `tests/fixtures/sync-threads/*` and `CHANGELOG.md` (one line). No `docs/setu-plan/**` edit,
  no new E-code (the closure-to-Thread.spawn limit uses the backend's existing E9102), no new
  dependency, does not touch `src/concurrency/check.ts`.
- The brief's open questions stand and are recorded, not answered: no plan page exists; the
  HIR has no spawn/channel node so the fixtures use the member-call spelling; Rust's erased
  `V` is not `Send` so a closure cannot cross `std::thread` (reported E9102); the compile
  subtest skips without rustc / g++.
- Out of scope, untouched: the std.sync module itself (WP-5.1.1–5.1.3), the other backends'
  thread rows, the thread pool (WP-5.2.x), parallel matmul (WP-5.3.x), atomics (WP-5.4.x),
  determinism (WP-5.5.x), any plan document.

## Ledger note

The review lane's commit 2c223706 (round 027) rewrote `ops/ledger.json` from a stale snapshot
and reverted WP-5.1.1 from `verified` to `implemented` (and WP-4.4.4 / WP-4.5.1 from `merged`
to `reviewed`). The verify lane re-verified WP-5.1.1 at head e6f43c75 in the same round (see
`ops/verifies/WP-5.1.1.md`) and set it back to `verified`. The other reverted entries are
outside the verify lane's write scope and are reported here, not patched.

## Verdict

**verified** — gate green, both new acceptance tests fail at base 2c223706 and pass at head
e6f43c75, CLI runs.
