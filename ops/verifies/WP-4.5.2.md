# WP-4.5.2 verify

- **Package:** WP-4.5.2 — Borrow rules (typecheck, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head f64a1667)
- **Implementing commit:** 7af155ba (original base 60eed91b); fix round 1: 0e02faab
- **Verified:** 2027-01-01, round 025 (second verify pass), verify lane

```
WP-4.5.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/ownership/view-borrow.test.ts -> fail (as expected) — exit 1, `# tests 2 / # pass 0 / # fail 2`, first failure `not ok 1 - borrow rules: an escaping view reports` (`the view is a borrow of its parent`, `0 !== 1`)
  after:  tests/ownership/view-borrow.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ f64a1667

All 20 checks ok, result line `VERIFY PASSED`, exit 0. Checks: node >= 20 (v20.20.2);
registry in sync; docs/setu-plan consistent; docs outside the plan consistent; docs site links;
public site; HEAD authored as the owner; ledger valid (150 entries); tsc --noEmit; tsc build;
node --test (2460 tests, 2454 pass, 6 skipped, 0 fail); fleet owner check; fleet metrics;
diagnostic style + the three catalogue sync checks; real-program token benchmark; determinism —
byte-identical rebuild 5a2c4ed4ced497254fa6b3bebbe929bffc0d778104bf0388fa91e05c588ca5d4.
(`npm install` ran before the gate — node_modules was absent in the fresh clone — so the gate's
install step was a no-op.)

## Before / after evidence

- **Before:** clean worktree at the original base 60eed91b (7af155ba^) with the current
  `tests/ownership/view-borrow.test.ts` copied from head and no change to
  `src/ownership/check.ts`. `npx tsc -p tsconfig.json` -> exit 0. Then
  `node --test dist/tests/ownership/view-borrow.test.js` -> exit 1, `# tests 2 / # pass 0 /
  # fail 2`; first failure `not ok 1 - borrow rules: an escaping view reports`,
  `ERR_ASSERTION: the view is a borrow of its parent — 0 !== 1`; second
  `not ok 2 - borrow rules: a view is a shared borrow of its parent`, `deepStrictEqual: [] vs
  ['E6002']`. No view-borrow rule at the base.
- **After:** on ai/phase-4-5 @ f64a1667, `node --test dist/tests/ownership/view-borrow.test.js`
  -> exit 0, `# tests 2 / # pass 2 / # fail 0`: "borrow rules: an escaping view reports" and
  "borrow rules: a view is a shared borrow of its parent". Also covered by the gate's
  `node --test` run (2460 tests, 2454 pass, 0 fail).
- **Fix round 1 (0e02faab):** the same two tests also pass at the fix's parent ee104c48, so the
  before/after evidence is taken from the original base 60eed91b as above. The fix touches
  `src/ownership/check.ts` only (+24/-…): `isViewCall` takes a member call only on the
  `std.memory` path and requires three arguments; `viewOfTemporary` and the view borrow resolve
  the parent through `basePlaceOf`, so a projection (`a.x`, `a[i]`) is a place.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- Files changed by the fix: `src/ownership/check.ts` only for this package. No
  `docs/setu-plan/**` edit, no new diagnostic code, no new dependency.
- Out of scope, untouched: the view type (WP-4.5.1), the kernel view rule (WP-4.5.3), the copy
  counter (WP-4.5.4), the phase 5 concurrency checks.

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
