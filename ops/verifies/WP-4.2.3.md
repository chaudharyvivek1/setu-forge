# WP-4.2.3 verify

- **Package:** WP-4.2.3 — read_at (stdlib-fs, phase 4) — re-verify after fix round 2
- **Branch:** `ai/phase-4-5` (shared branch, head 061f36bc)
- **Change under test:** the guarded `closeSync` in 60eed91b (parent 1a49b074; the unguarded
  form is also present at 6398a96b) plus the regression test 7a17078a (parent ddfaf514)
- **Verified:** 2027-01-01, round 020, verify lane

```
WP-4.2.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/fs/read-at.test.ts (head copy, base source 1a49b074) -> fail (as expected)
          exit 1, `# tests 5 / # pass 4 / # fail 1`, `not ok 5 - read_at: a failing close does not
          throw out of readAt`, `error: 'EIO probe: close failed'` / `code: 'EIO'`
  after:  tests/stdlib/fs/read-at.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 061f36bc

All 20 checks ok, result line `VERIFY PASSED`, exit 0: node >= 20 (v20.20.2); registry in sync;
docs/setu-plan consistent; docs outside the plan consistent; docs site links; public site; HEAD
authored as the owner; ledger valid (150 entries); tsc --noEmit; tsc build; node --test (2447
tests, 2441 pass, 6 skipped, 0 fail); fleet owner check; fleet metrics; diagnostic style + the
three catalogue sync checks; real-program token benchmark; determinism — byte-identical rebuild
4ad47cb0f12bac74bfd76d145e2b78744ec2c21259a59c4ee4cd6b6a172236fd. (`npm install` ran before the
gate — node_modules was absent in the fresh clone — so the gate's install step was a no-op.)

## Before / after evidence

- **Before (the fix):** clean worktree at 1a49b074 (60eed91b^) with the head copy of
  `tests/stdlib/fs/read-at.test.ts` and the base `src/stdlib/fs/read-at.ts` (unguarded
  `closeSync(fd)` in the `finally`). `npm run build` -> exit 0 (the head test compiles against
  the base — `syncBuiltinESMExports` and the patched `closeSync` need nothing new in the source).
  `node --test dist/tests/stdlib/fs/read-at.test.js` -> exit 1, `# tests 5 / # pass 4 / # fail 1`;
  `ok 1..4`, then `not ok 5 - read_at: a failing close does not throw out of readAt`,
  `error: 'EIO probe: close failed'`, `code: 'EIO'`. Same result at 6398a96b (also unguarded):
  `# tests 5 / # pass 4 / # fail 1`, same failing test. So the new regression test is red before
  the guarded close and green after.
- **Before (the acceptance test, module absent):** clean worktree at 7e42d266 (6398a96b^, no
  `src/stdlib/fs/` at all) with the head test copied in: `npm run build` -> `error TS2307: Cannot
  find module '../../../src/stdlib/fs/read-at.js'`; `node --test` -> exit 1, `# tests 1 / # pass
  0 / # fail 1`, `ERR_MODULE_NOT_FOUND … dist/src/stdlib/fs/read-at.js`. The acceptance test
  "read_at: reads the last 16 bytes correctly" is red before the package and green after.
- **After:** on ai/phase-4-5 @ 061f36bc, `node --test dist/tests/stdlib/fs/read-at.test.js` ->
  exit 0, `# tests 5 / # pass 5 / # fail 0` — the acceptance test "read_at: reads the last 16
  bytes correctly", "read_at: a missing path and an offset past the end are IoError Results",
  "read_at: a short read at the end of the file", "read_at: the arguments are checked" and
  "read_at: a failing close does not throw out of readAt". Also covered by the gate's
  `node --test` run (2447 tests, 2441 pass, 0 fail).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- 60eed91b touches `src/stdlib/fs/read-at.ts` only (the `finally` wraps `closeSync(fd)` in
  try/catch, +5/-1), plus its ledger and round report lines; 7a17078a touches
  `tests/stdlib/fs/read-at.test.ts` only (+32/-1, one new test). No `docs/setu-plan/**` edit, no
  new diagnostic code, no new dependency.
- The round-019 blocker (no failing-first evidence for the guarded close) is closed by 7a17078a:
  the test makes `node:fs.closeSync` throw EIO and asserts `readAt` still returns the ok Result.
- Out of scope, untouched: open/file handle (WP-4.2.1), stat (WP-4.2.2), path handling
  (WP-4.2.4), std.io cursor (4.3), mmap (4.4).

## Verdict

**verified** — gate green, the new regression test fails before the guarded close and passes
after, the acceptance test is red before the module existed, CLI runs.
