# verify — round 034

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ a3a357c4. Scope: phases 4-5.
`python3 tools/ledger.py next --status implemented --limit 3` returned WP-5.1.4, WP-5.2.3,
WP-5.3.2; the fourth `implemented` package, WP-5.3.3, was verified in the same run (all four are
phase 5, in scope).

Gate: `bash tools/verify.sh` on ai/phase-4-5 @ a3a357c4 -> exit 0, VERIFY PASSED, 20 of 20
checks ok (node --test 2538 tests, 2530 pass, 0 fail, 8 skipped; determinism byte-identical
rebuild d9f9f9504d5a73d89480bb50239ea600552fd11c3d9a185dab98ff724edb739e).

- **WP-5.1.4** — verified — before at 560ad13c: tsc exit 2, `tests/backend/cpp-threads.test.ts(104,3): error TS2724: '"../../src/backend/cpp/runtime.js"' has no exported member named 'cppRuntimeSource'` (same for `rustRuntimeSource`), node --test exit 1, 0 of 2 pass; after at head: rust 21 tests / cpp 22 tests, 0 fail, 2 compile subtests skipped (no rustc/g++). First failure: none.
- **WP-5.2.3** — verified — before at c8b7b8bc: tsc exit 2, `tests/stdlib/sync/cores.test.ts(43,3): error TS2305: Module '"../../../src/stdlib/sync/cores.js"' has no exported member 'availableCoreCount'`, node --test exit 1, 0 of 1 pass; after at head: 3 tests, 3 pass, 0 fail. First failure: none.
- **WP-5.3.2** — verified — before at 2454e5f6: tsc exit 2, `tests/stdlib/num/chunk.test.ts(31,38): error TS2307: Cannot find module '../../../src/stdlib/num/chunk.js' or its corresponding type declarations.`, node --test exit 1 ERR_MODULE_NOT_FOUND; after at head: 4 tests, 4 pass, 0 fail. First failure: none.
- **WP-5.3.3** — verified — before at b82bcf5e: tsc exit 2, `tests/stdlib/num/reduce.test.ts(36,66): error TS2307: Cannot find module '../../../src/stdlib/num/reduce.js' or its corresponding type declarations.`, node --test exit 1 ERR_MODULE_NOT_FOUND; after at head: 4 tests, 4 pass, 0 fail. First failure: none.

All four: `node dist/src/main.js --version` -> `setuc 0.0.4`. Ledger set to `verified`; the
per-package record is `ops/verifies/WP-5.1.4.md`, `WP-5.2.3.md`, `WP-5.3.2.md`, `WP-5.3.3.md`.

## Round 034, second verify pass — WP-5.2.1 (fix round 2)

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ 8fb16647. Gate:
`bash tools/verify.sh` -> exit 0, VERIFY PASSED, 21 of 21 checks ok (2539 tests / 2531 pass /
0 fail / 8 skipped, byte-identical rebuild
2e0a728ce5caaa54c3e1917f37a550566e4caedc9a78da01d5946756aa3b2e3c).

- **WP-5.2.1** (fix round 2, 5216a58d) — `verified`. Gate green;
  `tests/stdlib/sync/pool.test.ts` red at base e227ab30 (5216a58d^) with the head's test file
  (`node --test` exit 1, `# tests 6 / # pass 4 / # fail 2`, first failure
  `not ok 3 - pool: a worker that dies mid-task joins with a LockError at once` — actual
  'join: the task did not finish within 30000 ms', expected /the worker exited with code 3/,
  30 058 ms) and green at head 8fb16647 (`# tests 6 / # pass 6 / # fail 0`);
  `node dist/src/main.js --version` -> `setuc 0.0.4`. First failure: none.

Records: `ops/verifies/WP-5.2.1.md`.
