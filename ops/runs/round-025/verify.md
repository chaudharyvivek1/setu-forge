# verify — round 025

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ ee104c48. Gate:
`bash tools/verify.sh` -> exit 0, VERIFY PASSED, 20 of 20 checks ok, 2456 tests / 2450 pass /
0 fail / 6 skipped, byte-identical rebuild b4ce6991…bec696.

- **WP-5.1.2** — `verified`. Gate green; `tests/stdlib/sync/mutex.test.ts` red at base 2d42d777
  (`npm run build` exit 2, `tests/stdlib/sync/mutex.test.ts(43,23): error TS2307: Cannot find
  module '../../../src/stdlib/sync/mutex.js'`; `node --test` exit 1, ERR_MODULE_NOT_FOUND,
  `# tests 1 / # pass 0 / # fail 1`) and green at head (`# tests 3 / # pass 3 / # fail 0`);
  `node dist/src/main.js --version` -> `setuc 0.0.4`. First failure: none.

Records: `ops/verifies/WP-5.1.2.md`.

## Second verify pass — round 025

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ f64a1667. Gate:
`bash tools/verify.sh` -> exit 0, VERIFY PASSED, 20 of 20 checks ok, 2460 tests / 2454 pass /
0 fail / 6 skipped, byte-identical rebuild 5a2c4ed4…ca5d4.

- **WP-4.5.2** — `verified`. Gate green; `tests/ownership/view-borrow.test.ts` red at base
  60eed91b (`node --test` exit 1, `# tests 2 / # pass 0 / # fail 2`, first failure
  `borrow rules: an escaping view reports` — `the view is a borrow of its parent`, `0 !== 1`)
  and green at head (`# tests 2 / # pass 2 / # fail 0`). First failure: none.
- **WP-4.5.3** — `verified`. Gate green; `tests/stdlib/memory/kernel-view.test.ts` red at base
  c04e1ebd (exit 1, `# tests 2 / # pass 0 / # fail 2`, first failure
  `kernel-view: matmul runs on a view` — `E4004: Found buffer_view[float], expected
  buffer[float]`) and green at head (`# tests 2 / # pass 2 / # fail 0`). First failure: none.
- **WP-4.5.4** — `verified`. Gate green; `tests/stdlib/memory/copy-count.test.ts` red at base
  9978170a (tsc build exit 2, `error TS2307: Cannot find module
  '../../../src/stdlib/memory/copy-count.js'`; `node --test` exit 1, `# tests 1 / # pass 0 /
  # fail 1`) and green at head (`# tests 3 / # pass 3 / # fail 0`). First failure: none.
- **WP-5.1.3** — `verified`. Gate green; `tests/stdlib/sync/channel.test.ts` red at base
  b23a9856 (tsc build exit 2, `error TS18046: 'ch' is of type 'unknown'`; `node --test` exit 1,
  `ERR_MODULE_NOT_FOUND ... dist/src/stdlib/sync/channel.js`) and green at head
  (`# tests 3 / # pass 3 / # fail 0`). First failure: none.

`node dist/src/main.js --version` -> `setuc 0.0.4`. Records: `ops/verifies/WP-4.5.2.md`,
`ops/verifies/WP-4.5.3.md`, `ops/verifies/WP-4.5.4.md`, `ops/verifies/WP-5.1.3.md`.
