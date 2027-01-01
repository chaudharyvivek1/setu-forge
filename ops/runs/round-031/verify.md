# verify — round 031

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ 71e2d665. Gate: `bash tools/verify.sh`
-> exit 0, VERIFY PASSED, 20 of 20 checks ok, 2529 tests / 2521 pass / 0 fail, byte-identical
rebuild c0c9d787…9f34.

- **WP-4.5.3** — `verified`. Gate green; `tests/stdlib/memory/kernel-view.test.ts` red at base
  065a8909 (99ee0b31^, test from 99ee0b31): tsc exit 0, `node --test` exit 1, `# tests 3 / # pass 2
  / # fail 1`, `not ok 3 - kernel-view: a callee that lets the borrow escape is E4004`; green at
  head (`# tests 3 / # pass 3 / # fail 0`); `node dist/src/main.js --version` -> `setuc 0.0.4`.
  First failure: none. Record: `ops/verifies/WP-4.5.3.md`.
- **WP-5.2.1** — `verified`. Gate green; `tests/stdlib/sync/pool.test.ts` red at base 3343b21c
  (16d5caea^, test from 16d5caea): tsc exit 0, `node --test` exit 1, `# tests 5 / # pass 4 / # fail 1`,
  `not ok 3 - pool: a worker that dies mid-task joins with a LockError at once` — did not match
  `/the worker exited with code 3/` (~60 s, the join did not wake); green at head (`# tests 5 /
  # pass 5 / # fail 0`); `node dist/src/main.js --version` -> `setuc 0.0.4`.
  First failure: none. Record: `ops/verifies/WP-5.2.1.md`.
- **WP-5.3.1** — `verified`. Gate green; `tests/stdlib/num/matmul.test.ts` red at base b07ba138
  (4150adf2^, test from 4150adf2): tsc exit 2, `error TS2307: Cannot find module
  '../../../src/stdlib/num/matmul.js'`, `node --test` exit 1, ERR_MODULE_NOT_FOUND; green at head
  (`# tests 4 / # pass 4 / # fail 0`); `node dist/src/main.js --version` -> `setuc 0.0.4`.
  First failure: none. Record: `ops/verifies/WP-5.3.1.md`.

---

## Re-verify after fix round 1 — WP-5.2.2

Branch `ai/phase-4-5` @ 2454e5f6 (base 71e2d665). Gate `bash tools/verify.sh` -> exit 0, VERIFY
PASSED, 21 of 21 checks ok, 2530 tests / 2522 pass / 0 fail, byte-identical rebuild 63156754…a7d01.

- **WP-5.2.2** — `verified`. Gate green; `tests/stdlib/sync/deque.test.ts` red at base 71e2d665
  (0296d79c^, test from head): tsc exit 0, `node --test` exit 1, `# tests 5 / # pass 2 / # fail 3`,
  first failure `not ok 3 - deque: a full deque and a bad capacity are LockError Results` —
  `capacity 2097152 should be refused` (`'ok' !== 'err'`); also not ok 4 (int32 wrap,
  `-4294967292 !== 4`) and not ok 5 (fromShared RangeError, byte length not a multiple of 4).
  Green at head (`# tests 5 / # pass 5 / # fail 0`); `node dist/src/main.js --version` ->
  `setuc 0.0.4`. First failure: none. Record: `ops/verifies/WP-5.2.2.md`.
