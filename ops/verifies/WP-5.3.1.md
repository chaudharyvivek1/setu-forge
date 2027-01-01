# WP-5.3.1 verify

- **Package:** WP-5.3.1 — Row split (numeric, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ 71e2d665 (gate run here)
- **Implementing commit:** 4150adf2 (`feat(numeric): std.num row-split matmul`); pre-change base b07ba138 (4150adf2^). No commit after 4150adf2 touches `src/stdlib/num/matmul.ts` or `tests/stdlib/num/matmul.test.ts`.
- **Verified:** 2027-01-01, round 031, verify lane
- **Acceptance test:** `tests/stdlib/num/matmul.test.ts` — "row split: same output as single-thread" (4 cases)

```
WP-5.3.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/num/matmul.test.ts -> fail (as expected) — worktree at b07ba138 with the test file from 4150adf2, `npx tsc -p tsconfig.json` exit 2, `tests/stdlib/num/matmul.test.ts(36,48): error TS2307: Cannot find module '../../../src/stdlib/num/matmul.js'`; `node --test dist/tests/stdlib/num/matmul.test.js` -> exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../dist/src/stdlib/num/matmul.js'`
  after:  tests/stdlib/num/matmul.test.ts -> pass (exit 0, `# tests 4 / # pass 4 / # fail 0`)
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

- **Before:** detached worktree at b07ba138 (4150adf2^) with `tests/stdlib/num/matmul.test.ts`
  taken from 4150adf2 (`src/stdlib/num/` does not exist there): `npx tsc -p tsconfig.json` -> exit 2,
  `tests/stdlib/num/matmul.test.ts(36,48): error TS2307: Cannot find module '../../../src/stdlib/num/matmul.js' or its corresponding type declarations.`;
  `node --test dist/tests/stdlib/num/matmul.test.js` -> exit 1,
  `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../dist/src/stdlib/num/matmul.js'`.
- **After:** on ai/phase-4-5 @ 71e2d665, `node --test dist/tests/stdlib/num/matmul.test.js`
  -> exit 0, `# tests 4 / # pass 4 / # fail 0` (also inside the gate's node --test run).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
