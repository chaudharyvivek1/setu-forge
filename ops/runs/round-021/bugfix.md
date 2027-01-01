# Bug-fix — round 021

- **Branch:** `ai/phase-4-5`
- **Input:** the two `needs-fix` packages in `ops/ledger.json` — WP-4.2.3, WP-4.4.1
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED`, 20 of 20 checks ok
  (2450 tests, determinism `2730a6d4a5088ef31fd159d0813fa7cebd8c7637c06592ef4cb3d56e3e32771a`)

## WP-4.2.3 — read_at (stdlib-fs, phase 4)

- **Finding** (`ops/verifies/WP-4.2.3.md`): no regression test for the guarded `closeSync` —
  `tests/stdlib/fs/read-at.test.ts` was 4/4 green at base f25fe978.
- **State:** already cleared on the branch by fix round 2 — `7a17078a` ("read_at survives a
  failing close"), merged in `e4da98e5`; the round-019 merge had reset the status to `needs-fix`,
  and the round-020 verify lane moved it on to `verified` while this round ran. No code change
  this round; the ledger keeps the verify lane's `verified`.
- **Check:** `node --test dist/tests/stdlib/fs/read-at.test.js` -> `# tests 5 / # pass 5 / # fail 0`
  at head; the case is red at base f25fe978 (round-019 log, `not ok 5 — error: 'EIO probe: close failed'`).
- **Verdict:** **fixed** — nothing left for this lane; no ledger change.

## WP-4.4.1 — mmap shim (stdlib-io, phase 4) — fix round 1

- **Findings** (`ops/reviews/WP-4.4.1.md`, BLOCK, 2 blockers):
  1. [blocker] `src/stdlib/io/mmap.ts:180` — `closeSync(fd)` unguarded in the `finally`: a failing
     close throws out of `mmap` and discards the Result.
  2. [blocker] `src/stdlib/io/mmap.ts:190–191` — `withMapping`'s doc promises that a release that
     fails on an ok body turns the result into that err, but the `unmap` Result was discarded.
- **Fix** (`src/stdlib/io/mmap.ts` only, the same shape as `src/stdlib/fs/read-at.ts:167–172`):
  1. `finally { try { closeSync(fd); } catch { /* the map result already decided the outcome */ } }`.
  2. `withMapping` captures the body's result, releases once (`unmap`, and still releases when the
     body throws, rethrowing the body's error), and returns the release err when the body was ok
     and the release failed.
- **Test:** one new case in `tests/stdlib/io/mmap.test.ts` — "mmap: a release that fails on an ok
  body turns the result into that err": the body closes the mapping, the scope's release returns
  `EBADF`, and that err is the result. Red before the fix (`# tests 5 / # pass 4 / # fail 1`,
  `not ok 5`), green after (`# tests 5 / # pass 5 / # fail 0`). No existing test weakened, no
  plan edit, no refactoring.
- **Verdict:** **fixed** — package set `implemented` (back to verify). The 5 nits were not
  blockers and were left alone (one finding, one change).

## Fixed / not fixed

- WP-4.2.3 — no regression test: fixed (on branch since round 019; verified in round 020)
- WP-4.4.1 — blocker 1, unguarded `closeSync`: fixed
- WP-4.4.1 — blocker 2, `withMapping` discards the release result: fixed
