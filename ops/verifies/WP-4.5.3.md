# WP-4.5.3 verify

- **Package:** WP-4.5.3 — Pass to a kernel (typecheck, phase 4, risk high)
- **Branch:** `ai/phase-4-5` @ 71e2d665 (gate run here)
- **Implementing commit:** 99ee0b31 (`fix(typecheck): a method value on the kernel parameter and a lambda that captures it are escapes` — fix round 3); pre-change base 065a8909 (99ee0b31^). No commit after 99ee0b31 touches `src/typecheck/check.ts` or `tests/stdlib/memory/kernel-view.test.ts`.
- **Verified:** 2027-01-01, round 031, verify lane
- **Acceptance test:** `tests/stdlib/memory/kernel-view.test.ts` — "kernel-view: matmul runs on a view"

```
WP-4.5.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/memory/kernel-view.test.ts -> fail (as expected) — worktree at 065a8909 with the test file from 99ee0b31, `npx tsc -p tsconfig.json` exit 0, `node --test dist/tests/stdlib/memory/kernel-view.test.js` -> exit 1, `# tests 3 / # pass 2 / # fail 1`, first failure `not ok 3 - kernel-view: a callee that lets the borrow escape is E4004` (AssertionError: Expected values to be strictly deep-equal)
  after:  tests/stdlib/memory/kernel-view.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 71e2d665

Exit 0, result line `VERIFY PASSED`, 20 `ok:` lines, no `GATE FAILED`. Checks: node >= 20
(v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the plan consistent;
docs site links; public site; HEAD authored as the owner; ledger valid; tsc --noEmit; tsc build;
node --test (2529 tests, 2521 pass, 0 fail); fleet owner check; fleet metrics; diagnostic style
+ the three catalogue sync checks; real-program token benchmark; determinism — byte-identical
rebuild `c0c9d787eda7607ef01d15431f679da2b4013f62bebb7c83b072168745fa9f34`.

## Before / after evidence

- **Before:** detached worktree at 065a8909 (99ee0b31^) with `tests/stdlib/memory/kernel-view.test.ts`
  taken from 99ee0b31 (the two new escape cases): `npx tsc -p tsconfig.json` -> exit 0;
  `node --test dist/tests/stdlib/memory/kernel-view.test.js` -> exit 1, `# tests 3 / # pass 2 / # fail 1`.
  First failure: `not ok 3 - kernel-view: a callee that lets the borrow escape is E4004`,
  AssertionError: Expected values to be strictly deep-equal.
- **After:** on ai/phase-4-5 @ 71e2d665, `node --test dist/tests/stdlib/memory/kernel-view.test.js`
  -> exit 0, `# tests 3 / # pass 3 / # fail 0` (also inside the gate's node --test run).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
