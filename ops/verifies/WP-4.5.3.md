# WP-4.5.3 verify

- **Package:** WP-4.5.3 — Pass to a kernel (typecheck, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head f64a1667)
- **Implementing commit:** 56ca42d6 (original base c04e1ebd); fix round 1: 0e02faab
- **Verified:** 2027-01-01, round 025 (second verify pass), verify lane

```
WP-4.5.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/kernel-view.test.ts -> fail (as expected) — exit 1, `# tests 2 / # pass 0 / # fail 2`, first failure `not ok 1 - kernel-view: matmul runs on a view` (`E4004: Found \`buffer_view[float]\`, expected \`buffer[float]\`.` where no diagnostic was expected)
  after:  tests/stdlib/memory/kernel-view.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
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

## Before / after evidence

- **Before:** clean worktree at the original base c04e1ebd (56ca42d6^) with the current
  `tests/stdlib/memory/kernel-view.test.ts` copied from head and no change to
  `src/typecheck/check.ts`. `npx tsc -p tsconfig.json` -> exit 0. Then
  `node --test dist/tests/stdlib/memory/kernel-view.test.js` -> exit 1, `# tests 2 / # pass 0 /
  # fail 2`; first failure `not ok 1 - kernel-view: matmul runs on a view`,
  `deepStrictEqual: ['E4004: Found `buffer_view[float]`, expected `buffer[float]`.'] vs []`;
  second `not ok 2 - kernel-view: a view of the wrong element type is E4004`. No view argument
  rule at the base.
- **After:** on ai/phase-4-5 @ f64a1667, `node --test dist/tests/stdlib/memory/kernel-view.test.js`
  -> exit 0, `# tests 2 / # pass 2 / # fail 0`: "kernel-view: matmul runs on a view" and
  "kernel-view: a view of the wrong element type is E4004". Also covered by the gate's
  `node --test` run (2460 tests, 2454 pass, 0 fail).
- **Fix round 1 (0e02faab):** the same two tests pass at the fix's parent ee104c48, so the
  before/after evidence is taken from the original base c04e1ebd as above. The fix touches
  `src/typecheck/check.ts` only: the view rule applies only to a same-file fn argument whose
  body only reads that parameter (`viewArgumentAllowed`), never to a struct field, builtin or
  pipe; a view passed to a callee that returns or stores it is E4004.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- Files changed by the fix: `src/typecheck/check.ts` only for this package. No
  `docs/setu-plan/**` edit, no new diagnostic code, no new dependency.
- Out of scope, untouched: the view-borrow rule (WP-4.5.2), the copy counter (WP-4.5.4), the
  phase 5 concurrency checks.

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
