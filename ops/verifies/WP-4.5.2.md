# WP-4.5.2 verify

- **Package:** WP-4.5.2 — Borrow rules (typecheck, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head d7fa210d)
- **Implementing commit:** 7af155ba; fix round 2 lands in 7d9e8d7e; pre-fix base 6e8f44ab (7d9e8d7e^)
- **Verified:** 2027-01-01, round 028 (third verify pass, after fix round 2), verify lane

```
WP-4.5.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/ownership/view-borrow.test.ts -> fail (as expected) — exit 1, `# tests 3 / # pass 2 / # fail 1`, first failure `not ok 3 - borrow rules: only std.memory.bufferView is the view constructor` (deepStrictEqual: ['E6002'] vs [])
  after:  tests/ownership/view-borrow.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ d7fa210d

Exit 0, result line `VERIFY PASSED`, 20 of 20 checks ok, no `GATE FAILED` line. Checks: node >= 20
(v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the plan consistent; docs
site links; public site; HEAD authored as the owner; ledger valid (190 entries, 0 missing, 0
invalid); tsc --noEmit; tsc build; node --test (2508 tests, 2500 pass, 0 fail, 8 skipped); fleet
owner check; fleet metrics; diagnostic style + the three catalogue sync checks; real-program token
benchmark; determinism — byte-identical rebuild
bd598a63a288c9d1d78b73b92ead4f6260400d77a276474d79be3c432d7c0af0. (`npm install` ran before the
gate — node_modules was absent in the fresh clone.)

## Before / after evidence

- **Before:** worktree at the fix's parent 6e8f44ab (7d9e8d7e^) with the head's
  `tests/ownership/view-borrow.test.ts` copied in and no change to `src/ownership/check.ts`.
  `npx tsc -p tsconfig.json` -> exit 0. `node --test dist/tests/ownership/view-borrow.test.js`
  -> exit 1, `# tests 3 / # pass 2 / # fail 1`; first failure
  `not ok 3 - borrow rules: only std.memory.bufferView is the view constructor`,
  `Expected values to be strictly deep-equal: + ['E6002'] - []`. At the base `isViewCall` accepts
  any member call named `bufferView` / `buffer_view` as the constructor, so a user method
  `x.bufferView(...)` is misread as a view borrow and reports E6002.
- **After:** on ai/phase-4-5 @ d7fa210d, `node --test dist/tests/ownership/view-borrow.test.js`
  -> exit 0, `# tests 3 / # pass 3 / # fail 0`: "borrow rules: an escaping view reports", "borrow
  rules: a view is a shared borrow of its parent", "borrow rules: only std.memory.bufferView is
  the view constructor". Also covered by the gate's `node --test` run (2508 tests, 2500 pass,
  0 fail).
- **Fix round 2:** `isViewCall` takes a member call as the constructor only on the `std.memory`
  path (receiver is a member named `memory` on the ident `std`) and requires three arguments; a
  bare `std.bufferView` or `x.memory.bufferView` is an ordinary call. The qualified-form test is
  the one above.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- `src/ownership/check.ts` only for this package; no `docs/setu-plan/**` edit, no new diagnostic
  code, no new dependency.
- Out of scope, untouched: the view type (WP-4.5.1), the kernel view rule (WP-4.5.3), the copy
  counter (WP-4.5.4), the phase 5 concurrency checks.

## Verdict

**verified** — gate green, fails-before / passes-after proven on the fix round 2 test, CLI runs.
