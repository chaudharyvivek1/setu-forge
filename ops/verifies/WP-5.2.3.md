# WP-5.2.3 verify

- **Package:** WP-5.2.3 — Physical core default (stdlib-sync, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ a3a357c4 (gate run here)
- **Implementing commit:** c8b7b8bc (`feat(stdlib-sync): Physical core default pool size`);
  fix round 1: ecc5cfc7, a7c1d990, 529de942 (pre-fix base c8b7b8bc)
- **Verified:** 2027-01-01, round 034, verify lane — re-verify after fix round 1

```
WP-5.2.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/sync/cores.test.ts at c8b7b8bc (ecc5cfc7^, worktree, head test copied in)
          -> fail (as expected): npx tsc -p tsconfig.json exit 2,
          `tests/stdlib/sync/cores.test.ts(43,3): error TS2305: Module
          '"../../../src/stdlib/sync/cores.js"' has no exported member 'availableCoreCount'.`;
          node --test exit 1, `SyntaxError: The requested module
          '../../../src/stdlib/sync/cores.js' does not provide an export named 'availableCoreCount'`,
          `# tests 1 / # pass 0 / # fail 1`
  after:  tests/stdlib/sync/cores.test.ts at head a3a357c4 -> pass (exit 0,
          `# tests 3 / # pass 3 / # fail 0`): "core default: the default pool size is the host
          core count", "cores: the host core count is read once and cached", "cores: Pool.new()
          with no size defaults to the host core count"
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ a3a357c4

Wall clock 4 m 01 s, exit 0, result line `VERIFY PASSED`, 20 `ok:` lines, no `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the
plan consistent; docs site links; public site; HEAD authored as the owner; ledger valid;
tsc --noEmit; tsc build; node --test (2538 tests, 2530 pass, 0 fail, 8 skipped); fleet owner
check; fleet metrics; diagnostic style + the three catalogue sync checks; real-program token
benchmark; determinism — byte-identical rebuild
d9f9f9504d5a73d89480bb50239ea600552fd11c3d9a185dab98ff724edb739e.

## Before / after evidence (fix round 1)

- **Before:** detached worktree at c8b7b8bc (ecc5cfc7^) with the head's
  `tests/stdlib/sync/cores.test.ts` copied in: `npx tsc -p tsconfig.json` -> exit 2, one error —
  `TS2305: Module '"../../../src/stdlib/sync/cores.js"' has no exported member 'availableCoreCount'`;
  `node --test dist/tests/stdlib/sync/cores.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`.
  The fix round renamed the reader from `physicalCoreCount` to `availableCoreCount` because the
  value is a logical CPU count.
- **After:** on ai/phase-4-5 @ a3a357c4, `node --test dist/tests/stdlib/sync/cores.test.js` ->
  exit 0, `# tests 3 / # pass 3 / # fail 0`. The acceptance test (title per head:
  "core default: the default pool size is the host core count" — renamed from the brief's
  "…is the physical core count" in fix round 1) stubs the reader to 4 (the reference laptop) and
  gets 4, stubs to 1 and gets 1, reads the count once per default, and falls back to 1 on a
  zero, a missing value, a NaN or a throwing reader — never 0 and never a panic. The vacuous
  "not 8 logical CPUs" assertion was dropped in 529de942.
- **Fix round 1 at head:** `availableCoreCount()` documented as a logical CPU count (affinity
  and container-quota aware), the CHANGELOG line says logical CPU count, the cores test has no
  vacuous host assertion.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- The brief names no CLI command.

## Scope check

- Out of scope, untouched: the pool and its submit/shutdown (WP-5.2.1), the work-stealing deque
  (WP-5.2.2), the manifest setting (WP-5.2.4), the WP-5.1.x primitives, the agent scheduler
  `src/runtime/scheduler.ts`, parallel matmul (WP-5.3.x), any plan document.

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
