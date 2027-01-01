# WP-5.4.2 verify

- **Package:** WP-5.4.2 — Ordering annotations (stdlib-sync, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 2349bfa7 (gate run here)
- **Implementing commit:** 459e28fd (`feat(stdlib-sync): atomic memory_order argument on load,
  store and fetch_add`); pre-change base 2e6a2b98 (459e28fd^)
- **Verified:** 2027-01-02, round 038, verify lane
- **Acceptance test:** `tests/typecheck/atomic-ordering.test.ts` — "ordering annotations: each
  ordering compiles on both backends" (1 case)

```
WP-5.4.2 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/typecheck/atomic-ordering.test.ts at 2e6a2b98 (459e28fd^, worktree, head test
          copied in) -> fail (as expected): npx tsc -p tsconfig.json --noEmit exit 0,
          npx tsc -p tsconfig.json exit 0; node --test
          dist/tests/typecheck/atomic-ordering.test.js exit 1, `# tests 1 / # pass 0 / # fail 1`;
          first failure `not ok 1 - ordering annotations: each ordering compiles on both
          backends`, assertion "fetch_add takes memory_order.relaxed and still gives the old
          value": actual ['E3001','E4005','E4019'] vs expected []
  after:  tests/typecheck/atomic-ordering.test.ts at head 2349bfa7 -> pass (exit 0,
          `# tests 1 / # pass 1 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); the brief names no CLI
          command; `setuc check` on the three memory_order samples -> ok / E4007 / ok (below)
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 2349bfa7

One sandbox call, wall clock 4 m 03 s, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines and
no `GATE FAILED`. Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent;
docs outside the plan consistent; docs site links; public site; HEAD authored as the owner
(vivekchaudhary.b@gmail.com); ledger valid (150 work packages covered, 0 missing, 0 invalid
status); tsc --noEmit; tsc build; node --test (2546 tests, 2538 pass, 0 fail, 8 skipped);
fleet owner check; fleet metrics; diagnostic style + the three catalogue sync checks;
real-program token benchmark; matmul scaling page in sync (WP-5.3.4); determinism —
byte-identical rebuild `337d769c8a6fdcfa1370538e9c1302b8bfe86971c2d8a4439dc0a6f620e37005`.
(`npm install` had been run before the gate call.)

## Before / after evidence

- **Before:** worktree at 2e6a2b98 (459e28fd^) with the head's
  `tests/typecheck/atomic-ordering.test.ts` copied in. `npx tsc -p tsconfig.json --noEmit` ->
  exit 0, `npx tsc -p tsconfig.json` -> exit 0 (the test imports only `analyzeSource` from
  `src/cli.js`, which exists at base). `node --test
  dist/tests/typecheck/atomic-ordering.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`,
  `not ok 1 - ordering annotations: each ordering compiles on both backends`, AssertionError on
  "fetch_add takes memory_order.relaxed and still gives the old value": actual
  `['E3001','E4005','E4019']` (E3001 `memory_order` not in scope, E4005 arity, E4019 unknown
  field), expected `[]`.
- **After:** on ai/phase-4-5 @ 2349bfa7, `node --test
  dist/tests/typecheck/atomic-ordering.test.js` -> exit 0, `# tests 1 / # pass 1 / # fail 0`:
  `ok 1 - ordering annotations: each ordering compiles on both backends`. The case covers all
  three orderings (`memory_order.relaxed`, `.acquire_release`, `.seq_cst`) on `load`, `store`
  and `fetch_add` with the method's own result type; the argument omitted still accepted
  (seq_cst default); an ordering bound to a name passing as the argument; unknown names
  (`acquire`, `release`, `consume`, `Relaxed`) -> E4007; an int or string in the ordering
  position -> E4004; an extra argument -> E4005; the value argument still checked -> E4004;
  `load` result still the element type -> E4001; `atomic[bool]` takes an ordering too.
- **Files (459e28fd):** `src/typecheck/check.ts` (the `memory_order` namespace — 3 members —
  and the optional ordering parameter on the atomic methods), `src/frontend/name-resolution.ts`
  (`memory_order` added to the prelude), 8 `tests/fixtures/name-resolution/*.symbols`
  snapshots regenerated for the shifted prelude symbol ids,
  `tests/typecheck/atomic-ordering.test.ts` (new), `CHANGELOG.md` (one line).
  `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0). The brief names no CLI command.
- `setuc check` on `let c: atomic[int] = 0` / `let old: int = c.fetch_add(1,
  memory_order.relaxed)` / `print(old)` -> `ok (0 diagnostics)`, exit 0.
- `setuc check` on `c.fetch_add(1, memory_order.bogus)` -> exit 1, `error[E4007]: Unknown
  field in struct literal` at the ordering position.
- `setuc check` on `c.fetch_add(1)` (argument omitted) -> `ok (0 diagnostics)`, exit 0.

## Scope check

- Out of scope, untouched: the atomic type (WP-5.4.1, already verified), the backend emit of
  the ordering (WP-5.4.3, status briefed), the memory model page (WP-5.4.4), std.sync
  primitives (WP-5.1.x), the thread pool and parallel matmul (WP-5.2.x, WP-5.3.x),
  determinism (WP-5.5.x), any plan document.
- **Note for the record (brief open question 3):** the ordering is a typecheck-level parameter
  only. `src/sir/instructions.ts` keeps the two-operand `atomic_rmw %d = %a.fetch_add(%v) : int`
  (IR-075) and `src/sir/verify.ts` its regex — the ordering does not go into the instruction.
  Nothing lowers or emits `memory_order` yet: `grep -rln "memory_order" src` finds only
  `src/typecheck/check.ts` and `src/frontend/name-resolution.ts`; no `Ordering::*` or
  `std::memory_order_*` exists in `src/backend`. The brief's acceptance line "each ordering
  compiles on both backends" is therefore only the typecheck half here; the backend emit is
  WP-5.4.3's scope per brief §6, and this package does not claim it.

## Re-run at the rebased head 2f4bbcc7

The branch moved while this record was being committed: 764ea5e6 (WP-5.2.4 fix round 3, the
bug-fix lane) touched `src/cli.ts` and `src/stdlib/sync/threads.ts`, and 30bb5d10 updated
`ops/ledger.json`. The gate was run again on the rebased head 2f4bbcc7 (this record's own
commit): `bash tools/verify.sh` -> exit 0, VERIFY PASSED, 22 of 22 checks ok, node --test 2546
tests / 2538 pass / 0 fail / 8 skipped, determinism byte-identical rebuild
`5d10d376d2dc1048932b8dad4bb130658e1f7d4b95e95d45e6479aab7e0cdfd9`; `node dist/src/main.js
--version` -> `setuc 0.0.4`; `node tools/gen-scaling-benchmark.mjs --check` -> exit 0. The
acceptance tests at 2f4bbcc7: `node --test dist/tests/benchmark/matmul-scaling.test.js
dist/tests/typecheck/atomic-ordering.test.js` -> exit 0, 4 tests / 4 pass / 0 fail. The
before/after evidence above was measured against the same base commits, which the new commits
do not touch.

## Verdict

**verified** — gate green, fails-before (E3001/E4005/E4019 on `memory_order.relaxed`) /
passes-after proven, the three orderings accepted on load/store/fetch_add, an unknown name
rejected (E4007), the omitted argument still seq_cst.
