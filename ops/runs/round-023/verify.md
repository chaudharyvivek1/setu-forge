# verify — round 023

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ 59c5b748. Gate:
`bash tools/verify.sh` -> exit 0, VERIFY PASSED, 20 of 20 checks ok, 2453 tests / 2447 pass /
0 fail / 6 skipped, byte-identical rebuild 8d0d4017…8b0d0.

- **WP-4.4.1** — `verified`. Gate green; `tests/stdlib/io/mmap.test.ts` red at base 63a2a495
  (`# tests 5 / # pass 4 / # fail 1`, first failure `not ok 5 - mmap: a release that fails on an
  ok body turns the result into that err`, 'ok' !== 'err') and green at head (`# tests 5 /
  # pass 5 / # fail 0`); `node dist/src/main.js --version` -> `setuc 0.0.4`. First failure: none.
- **WP-4.4.3** — `verified`. Gate green; `tests/stdlib/io/tensor-table.test.ts` red at base
  0116173a (`# tests 5 / # pass 4 / # fail 1`, first failure `not ok 5 - tensor table: a
  metadata array of arrays is an invalid Result, never a throw`, RangeError: Maximum call stack
  size exceeded) and green at head (`# tests 5 / # pass 5 / # fail 0`); `node dist/src/main.js
  --version` -> `setuc 0.0.4`. First failure: none.
- **WP-4.5.1** — `verified`. Gate green; `tests/stdlib/memory/view.test.ts` red at base c6e9b01f
  (`tsc` exit 2, `view.test.ts(107,3): error TS2578: Unused '@ts-expect-error' directive.`) and
  green at head (tsc --noEmit exit 0, `# tests 6 / # pass 6 / # fail 0`); `node dist/src/main.js
  --version` -> `setuc 0.0.4`. First failure: none.

Records: `ops/verifies/WP-4.4.1.md`, `ops/verifies/WP-4.4.3.md`, `ops/verifies/WP-4.5.1.md`.
