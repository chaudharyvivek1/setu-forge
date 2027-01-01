# WP-5.4.1 verify

- **Package:** WP-5.4.1 — Atomic type (stdlib-sync, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 4b1717a5 (gate run here; also run green at 0d5d977a before the
  round-037 bug-fix commit 370de939 / 4b1717a5 landed). The branch was force-updated again to
  06b91e78 (round 038 integrate) while this record was being committed; `git diff 4b1717a5
  06b91e78` touches only `ops/ledger.json`, `ops/state.json`, `ops/runs/round-037.md` and
  `ops/runs/round-038/integrate.md` — no source, test or tool file — so the gate result carries.
- **Implementing commit:** the code is carried in **47961ca6** (`feat(numeric): Chunk sizing`,
  round 37); the ledger note's `bedaf8ed` (implement) and `fda92ed9` are not in history — the
  branch was force-updated and the round-036 implement commits were folded into 47961ca6.
  Pre-change base **8215cb18** (47961ca6^). `git diff 47961ca6..4b1717a5` touches only
  `ops/**` (ledger, runs, verifies) and `tools/gen-scaling-benchmark.mjs` (WP-5.3.4 fix, not
  this package) — nothing in the atomic code or its test after 47961ca6.
- **Verified:** 2027-01-02, round 037, verify lane
- **Acceptance test:** `tests/typecheck/atomic-type.test.ts` — "atomic type: the counter test is
  exact" (1 case)

```
WP-5.4.1 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/typecheck/atomic-type.test.ts at 8215cb18 (47961ca6^, worktree, head test copied
          in) -> fail (as expected): npx tsc -p tsconfig.json exit 0;
          node --test dist/tests/typecheck/atomic-type.test.js exit 1,
          `# tests 1 / # pass 0 / # fail 1`;
          first failure `not ok 1 - atomic type: the counter test is exact` — assertion
          "the atomic.md example checks clean": actual ['E3008','E4001','E4019','E4019','E4019']
          vs expected [] (unknown type `atomic`)
  after:  tests/typecheck/atomic-type.test.ts at head 4b1717a5 -> pass (exit 0,
          `# tests 1 / # pass 1 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 4b1717a5

Wall clock 4 m 04 s, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines, no `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the
plan consistent; docs site links; public site; HEAD authored as the owner
(vivekchaudhary.b@gmail.com); ledger valid (190 entries, 0 missing, 0 invalid status);
tsc --noEmit; tsc build; node --test (2545 tests, 2537 pass, 0 fail, 8 skipped); fleet owner
check; fleet metrics; diagnostic style + the three catalogue sync checks; real-program token
benchmark; matmul scaling page; determinism — byte-identical rebuild
`2a351e1f45fba76c44340a8a0e3c0d267e40b89b9c5190bfa469f890331af448`.

## Before / after evidence

- **Before:** detached worktree at 8215cb18 (47961ca6^) with the head's
  `tests/typecheck/atomic-type.test.ts` copied in. `npx tsc -p tsconfig.json` -> exit 0 (the
  test only imports `analyzeSource` from `src/cli.js`, which exists at base).
  `node --test dist/tests/typecheck/atomic-type.test.js` -> exit 1, `# tests 1 / # pass 0 /
  # fail 1`, `not ok 1 - atomic type: the counter test is exact`, `AssertionError` on
  "the atomic.md example checks clean": actual `['E3008','E4001','E4019','E4019','E4019']`
  (E3008 the type `atomic` is not in scope; E4019 the three methods on an unknown type),
  expected `[]`.
- **After:** on ai/phase-4-5 @ 4b1717a5, `node --test dist/tests/typecheck/atomic-type.test.js`
  -> exit 0, `# tests 1 / # pass 1 / # fail 0`: `ok 1 - atomic type: the counter test is exact`.
  The case covers the atomic.md Syntax example checking clean, `load()` -> int, `store(v)` takes
  int, `fetch_add(n)` takes int, E4001 for a string initialiser, E4004 for a string argument to
  `store`/`fetch_add` and for using the atomic where an int is expected, E4010 for arity 0 and 2,
  E4019 for an unknown method, and `atomic[bool]` with a bool store/load.
- **Files:** `src/typecheck/decls.ts` (`["atomic", 1]` in `STANDARD_TYPE_ARITY`),
  `src/typecheck/check.ts` (atomic member table + `atomicElement` initialiser rule),
  `src/frontend/name-resolution.ts` (`"atomic"` in `PRELUDE_ITEMS` — scope growth: the type name
  had to be in scope before the checker saw it), `tests/typecheck/atomic-type.test.ts` (new),
  `tests/fixtures/name-resolution/*.symbols` (8 snapshot files regenerated for the shifted
  prelude symbol ids), `CHANGELOG.md` (one line). `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0). The brief names no CLI command.
- `node dist/src/main.js check` on the atomic.md Syntax example
  (`let counter: atomic[int] = 0` / `fetch_add(1)` / `store(5)` / `let n: int = load()` / `print`)
  -> `ok (0 diagnostics)`, exit 0.
- `node dist/src/main.js check` on `let c: atomic[int] = "x"` -> exit 1,
  `error[E4001]: Type mismatch in let binding`.

## Scope check

- Out of scope, untouched: memory-order annotations (WP-5.4.2), backend emit of atomic ops
  (WP-5.4.3), memory model docs (WP-5.4.4), std.sync primitives (WP-5.1.x), thread pool and
  parallel matmul (WP-5.2.x, WP-5.3.x), the SIR `atomic_rmw` opcode, `Shared[T]`, any plan
  document. Type-level only — no lowering, no runtime shim, no new diagnostic code.
