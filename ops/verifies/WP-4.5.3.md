# WP-4.5.3 verify

- **Package:** WP-4.5.3 — Pass to a kernel (typecheck, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head d7fa210d)
- **Implementing commit:** 56ca42d6; fix round 2 lands in 738feb29; pre-fix base 46d94ba7 (738feb29^)
- **Verified:** 2027-01-01, round 028 (third verify pass, after fix round 2), verify lane

```
WP-4.5.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/kernel-view.test.ts -> fail (as expected) — exit 1, `# tests 3 / # pass 2 / # fail 1`, first failure `not ok 3 - kernel-view: a callee that lets the borrow escape is E4004` (deepStrictEqual: [] vs ['E4004: Found `buffer_view[float]`, expected `buffer[float]`.'])
  after:  tests/stdlib/memory/kernel-view.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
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
bd598a63a288c9d1d78b73b92ead4f6260400d77a276474d79be3c432d7c0af0.

## Before / after evidence

- **Before:** worktree at the fix's parent 46d94ba7 (738feb29^) with the head's
  `tests/stdlib/memory/kernel-view.test.ts` copied in and no change to
  `src/typecheck/check.ts`. `npx tsc -p tsconfig.json` -> exit 0. `node --test
  dist/tests/stdlib/memory/kernel-view.test.js` -> exit 1, `# tests 3 / # pass 2 / # fail 1`;
  first failure `not ok 3 - kernel-view: a callee that lets the borrow escape is E4004`,
  `Expected values to be strictly deep-equal: + [] - ['E4004: Found `buffer_view[float]`,
  expected `buffer[float]`.']`. At the base a view passed to a callee that lets the borrow
  escape (method receiver, write-through) is accepted with no diagnostic.
- **After:** on ai/phase-4-5 @ d7fa210d, `node --test dist/tests/stdlib/memory/kernel-view.test.js`
  -> exit 0, `# tests 3 / # pass 3 / # fail 0`: "kernel-view: matmul runs on a view", "kernel-view:
  a view of the wrong element type is E4004", "kernel-view: a callee that lets the borrow escape is
  E4004". Also covered by the gate's `node --test` run (2508 tests, 2500 pass, 0 fail).
- **Fix round 2:** `escapesByName` treats a member/index base as an escape when it is an assign
  target or a call callee; the method-receiver and write-through tests are the ones above.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- `src/typecheck/check.ts` only for this package; no `docs/setu-plan/**` edit, no new diagnostic
  code, no new dependency.
- Out of scope, untouched: the view-borrow rule (WP-4.5.2), the copy counter (WP-4.5.4), the
  phase 5 concurrency checks.

## Verdict

**verified** — gate green, fails-before / passes-after proven on the fix round 2 test, CLI runs.
