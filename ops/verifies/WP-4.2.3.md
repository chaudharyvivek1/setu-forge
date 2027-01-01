# WP-4.2.3 verify

- **Package:** WP-4.2.3 — read_at (stdlib-fs, phase 4) — re-verify after fix round 1
- **Branch:** `ai/phase-4-5` (shared branch, head a64e757a)
- **Fix commit:** 1ae8a7a1 (base f25fe978); the package was first implemented in 4e1c52b0
  (verified round 014) and blocked by the review lane in round 018
- **Verified:** 2027-01-01, round 019, verify lane

```
WP-4.2.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/fs/read-at.test.ts -> pass at base f25fe978 (4 of 4) — BAD: no failing-first evidence, the fix commit adds no test
  after:  tests/stdlib/fs/read-at.test.ts -> pass (exit 0, `# tests 4 / # pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: no regression test for the fix — read-at.test.ts is green at the base, so nothing in the suite makes closeSync fail
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ a64e757a

All 20 checks ok, result line `VERIFY PASSED`, exit 0: node >= 20 (v20.20.2); registry in sync;
docs/setu-plan consistent; docs outside the plan consistent; docs site links; public site; HEAD
authored as the owner; ledger valid (150 entries); tsc --noEmit; tsc build; node --test (2444
tests, 2438 pass, 6 skipped, 0 fail); fleet owner check; fleet metrics; diagnostic style + the
three catalogue sync checks; real-program token benchmark; determinism — byte-identical rebuild
05696a3c58df261dad0b2ef07de55dee97e5b0b8cfb4d42e1e36a04e1df528f3.

## What was re-verified

The round-018 review blocked WP-4.2.3 on one blocker: `src/stdlib/fs/read-at.ts:168`,
`closeSync(fd)` unguarded in the `finally`, so a failing close throws out of `readAt` and
discards the Result. Fix 1ae8a7a1 wraps it: `finally { try { closeSync(fd); } catch { /* the read
result already decided the outcome */ } }` — the shape `src/stdlib/fs/file.ts:146–150` uses.
Scope of 1ae8a7a1: `src/stdlib/fs/read-at.ts` only (5 insertions, 1 deletion). No plan edit, no
other code touched. The two nits of the review are not blockers and are not re-checked here.

## Before / after evidence

- **Before (the fix):** clean worktree at base f25fe978 (1ae8a7a1^), `npx tsc -p tsconfig.json`
  -> exit 0, `node --test dist/tests/stdlib/fs/read-at.test.js` -> **exit 0, `# tests 4 / # pass 4
  / # fail 0`**. The fix commit adds no test, so the acceptance test is green before the change:
  no failing-first evidence from the suite. The round-018 review said as much — "the blocker at
  `read-at.ts:168` is not caught by the suite — no test makes `closeSync` fail".
- **Behaviour probe (mine, not committed, run against both builds):** `node:fs.closeSync` is
  made to throw EIO (`fs.closeSync = …; syncBuiltinESMExports()`), then `readAt(path, 1008, 16)`
  on a 1,024-byte file is called —
  - base f25fe978: `THREW: EIO probe: close failed (EIO)` — the exception leaves `readAt`
    instead of the Result (the blocker reproduced);
  - head a64e757a: `returned: ok 16 bytes` — the Result survives the failing close (fix
    confirmed).
- **After:** on ai/phase-4-5 @ a64e757a, `node --test dist/tests/stdlib/fs/read-at.test.js` ->
  exit 0, `# tests 4 / # pass 4 / # fail 0`; also covered by the gate's `node --test` run
  (2444 tests, 2438 pass, 0 fail).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).

## Failed check

- **no regression test.** The code fix is correct (probe above) but nothing in the suite guards
  it: `tests/stdlib/fs/read-at.test.ts` is 4/4 green at the base f25fe978, so a later change can
  put the unguarded `closeSync` back with the gate still green. The fix commit 1ae8a7a1 touches
  only `src/stdlib/fs/read-at.ts` — no test file. Needed: one case in
  `tests/stdlib/fs/read-at.test.ts` that makes `closeSync` fail (patch `node:fs.closeSync` and
  `syncBuiltinESMExports()`, then `readAt(path, 1008, 16)` must return a Result and not throw) —
  red at f25fe978, green at a64e757a.

## Verdict

**needs-fix** — gate green and the fix confirmed by probe, but the fix ships with no test that
fails before and passes after; the acceptance test is green at the base, so the blocker is not
guarded by the suite.
