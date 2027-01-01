# verify — round 027

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ c07108df. Gate:
`bash tools/verify.sh` -> exit 0, VERIFY PASSED, 20 of 20 checks ok, 2462 tests / 2456 pass /
0 fail / 6 skipped, byte-identical rebuild 7925eaca…66d02af.

- **WP-5.1.1** (fix round 1) — `verified`. Gate green; `tests/stdlib/sync/thread.test.ts` red at
  base 738feb29 (`node --test` exit 1, `# tests 4 / # pass 2 / # fail 2`, first failure
  `not ok 3 - thread join: a body that throws asynchronously joins with a LockError` — actual
  `join: the thread did not report within 10000 ms`, expected to match /late boom/) and green
  at head c07108df (`# tests 4 / # pass 4 / # fail 0`); `node dist/src/main.js --version` ->
  `setuc 0.0.4`. First failure: none.

Records: `ops/verifies/WP-5.1.1.md`.

- **WP-5.1.4** (round 027) — `verified`. Gate green at e6f43c75 (20 of 20 checks ok, 2502 tests /
  2494 pass / 0 fail / 8 skipped, rebuild 6cfb63d3…7b09598); `tests/backend/rust-threads.test.ts`
  and `tests/backend/cpp-threads.test.ts` red at base 2c223706 (`tsc` exit 2, TS2307/TS2305 on
  `src/backend/{rust,cpp}/concurrency.js`, `node --test` exit 1, `# tests 2 / # pass 0 / # fail 2`,
  first failure `not ok 2 - dist/tests/backend/rust-threads.test.js` — ERR_MODULE_NOT_FOUND
  `dist/src/backend/rust/concurrency.js`) and green at e6f43c75 (`# tests 40 / # pass 38 /
  # fail 0 / # skipped 2`, the two compile subtests skipped: no rustc / g++); `node
  dist/src/main.js --version` -> `setuc 0.0.4`. First failure: none.

Records: `ops/verifies/WP-5.1.4.md`. Ledger note: review commit 2c223706 rewrote
`ops/ledger.json` from a stale snapshot and reverted WP-5.1.1 `verified` -> `implemented` (and
WP-4.4.4 / WP-4.5.1 `merged` -> `reviewed`); WP-5.1.1 was re-verified at e6f43c75 and set back
to `verified` in this same round. The other reverted entries are reported, not patched.
