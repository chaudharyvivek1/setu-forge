# WP-4.5.4 verify

- **Package:** WP-4.5.4 — Copy-count test (typecheck, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head f64a1667)
- **Implementing commit:** 4d69871f (original base 9978170a); fix round 1: 0e02faab
- **Verified:** 2027-01-01, round 025 (second verify pass), verify lane

```
WP-4.5.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/copy-count.test.ts -> fail (as expected) — tsc build exit 2, `tests/stdlib/memory/copy-count.test.ts(61,54): error TS2307: Cannot find module '../../../src/stdlib/memory/copy-count.js'`; `node --test` exit 1, `# tests 1 / # pass 0 / # fail 1`
  after:  tests/stdlib/memory/copy-count.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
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

- **Before:** clean worktree at the original base 9978170a (4d69871f^) with the current
  `tests/stdlib/memory/copy-count.test.ts` copied from head. `npx tsc -p tsconfig.json` fails:
  `tests/stdlib/memory/copy-count.test.ts(61,54): error TS2307: Cannot find module
  '../../../src/stdlib/memory/copy-count.js'` — the copy counter does not exist at the base;
  `node --test dist/tests/stdlib/memory/copy-count.test.js` -> exit 1, `# tests 1 / # pass 0 /
  # fail 1` (the module cannot load).
- **After:** on ai/phase-4-5 @ f64a1667, `node --test dist/tests/stdlib/memory/copy-count.test.js`
  -> exit 0, `# tests 3 / # pass 3 / # fail 0`: "copy-count: zero copies in the forward pass",
  "copy-count: an allocating read is counted", "copy-count: a view aliases its parent and a copy
  does not". Also covered by the gate's `node --test` run (2460 tests, 2454 pass, 0 fail).
- **Fix round 1 (0e02faab):** the three tests pass at the fix's parent ee104c48 too, so the
  before/after evidence is taken from the original base 9978170a as above. The fix changes
  `src/stdlib/memory/copy-count.ts` (header states what the counter observes),
  `src/stdlib/memory/allocator.ts` and `src/stdlib/memory/arena.ts` (realloc and ensureCapacity
  record their copies; headers name the copy counter exception), and
  `tests/stdlib/memory/copy-count.test.ts` (builds the window from `tensor.value.bytes()`,
  asserts the aliasing identity on every view, adds the negative case).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- Files changed by the fix: `src/stdlib/memory/copy-count.ts`, `src/stdlib/memory/allocator.ts`,
  `src/stdlib/memory/arena.ts`, `tests/stdlib/memory/copy-count.test.ts`. No
  `docs/setu-plan/**` edit, no new diagnostic code, no new dependency.
- Out of scope, untouched: the view-borrow rule (WP-4.5.2), the kernel view rule (WP-4.5.3), the
  phase 5 concurrency checks.

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
