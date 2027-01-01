# WP-5.4.1 review

- **Package:** WP-5.4.1 — Atomic type (stdlib-sync, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 0d99bbb6 — `src/typecheck/decls.ts:110` (`["atomic", 1]`),
  `src/typecheck/check.ts:866` (the `atomicElement` initialiser rule), `src/typecheck/check.ts:1872-1880`
  (load/store/fetch_add member table), `src/typecheck/check.ts:1966` (`atomicElement` helper),
  `src/frontend/name-resolution.ts:149` (`"atomic"` appended to `PRELUDE_ITEMS`),
  `tests/typecheck/atomic-type.test.ts` (new, 84 lines), 8 regenerated
  `tests/fixtures/name-resolution/*.symbols`, `CHANGELOG.md:8` one line.
  No prior review.
- **Reviewed:** 2027-01-02, round 039, review lane (reviewer sub-agent + lane re-check at head)
- **Diff note:** `git diff main...ai/phase-4-5` is cumulative over the whole branch; the WP-5.4.1
  code was folded into commit 47961ca6 (`feat(numeric): Chunk sizing`) by a branch force-update.
  This review is of the WP-5.4.1 files at head. The `memory_order` code now visible in
  `src/typecheck/check.ts` (lines 1094, 1161-1167, 1191-1197, 1860-1868) and `CHANGELOG.md:7`
  belong to WP-5.4.2 (459e28fd) and were reviewed separately.

## Verdict

**SHIP** — 0 blockers, 5 nits.

## Findings

- [nit] `tests/typecheck/atomic-type.test.ts:5` — the header comment says the Syntax example
  "was E3001/E4019" before this change; the base-commit codes are `E3008` (type `atomic` not in
  scope), `E4001` and three `E4019` (one per method on the unknown type), exactly as the verify
  record states. Write `E3008/E4001/E4019` so the comment agrees with the evidence.
- [nit] `CHANGELOG.md:8` — "an arity other than 1 is E4010" holds only in a signature
  (`fn f(x: atomic)` / `atomic[int, int]` -> E4010). In a `let` annotation (`let c: atomic = 0`)
  the code is E4001, because annotations do not arity-check (`list` behaves identically).
  Suggest "a signature naming `atomic` with arity other than 1 is E4010".
- [nit] `tests/typecheck/atomic-type.test.ts:33-53` — `CHANGELOG.md:8` and
  `src/typecheck/check.ts:1876` claim `store(v)` gives `unit`, but no assertion covers the
  return type of `store` (behaviour is correct: `let u: unit = c.store(1)` is clean,
  `let u: int = c.store(1)` is E4001). Add one assertion.
- [nit] `src/typecheck/check.ts:1872` — the member table keys only on the type name and arity,
  so `atomic[string]`, `atomic[float]` and `atomic[list[int]]` typecheck clean while
  atomic.md (LANG-077) scopes atomics to "int, bool and pointer-sized values". Brief open
  question 2 defers the element-type question and the acceptance test does not require a
  restriction, so this is a follow-up package (with an E-code), not a blocker.
- [nit] `src/typecheck/check.ts:866` — the element-type initialiser rule is applied only in
  `checkLet`; `fn g() -> atomic[int] { return 0 }` is E4003 while `let c: atomic[int] = 0` is
  clean. Consistent with the brief (which only asks for the `let` rule); worth a follow-up.

## Scope check

In brief: `src/typecheck/decls.ts:110` (`["atomic", 1]`), `src/typecheck/check.ts:866`
(atomicElement initialiser rule), `src/typecheck/check.ts:1872-1880` (load/store/fetch_add
member table), `src/typecheck/check.ts:1966` (`atomicElement` helper),
`tests/typecheck/atomic-type.test.ts` (new), `CHANGELOG.md:8` (one line).

Out of brief but justified and documented: `src/frontend/name-resolution.ts:149` (`"atomic"`
appended to `PRELUDE_ITEMS` — the type name had to be in scope before the checker could see
it; the verify block declares it as scope growth) and the 8 regenerated
`tests/fixtures/name-resolution/*.symbols` snapshots, the mechanical and deterministic
consequence (`atomic` is appended last, so ids of the items above do not move).
`src/types/types.ts` not touched (not needed — `atomic[T]` is a named type).
`git diff main...ai/phase-4-5 -- docs/setu-plan` is empty; the LANG-077 page already
describes the behaviour. Type-level only: no SIR lowering, no second opcode, no backend emit,
no memory_order argument, no new diagnostic code (E3008, E4001, E4004, E4010, E4019 all
pre-exist). No new dependency, no commented-out code, no TODO. Deterministic: no timestamps,
no randomness, no map-iteration dependence.

## Verifier block (quoted)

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

(`ops/verifies/WP-5.4.1.md`, verified 2027-01-02 round 037.)

## Lane run

At head 0d99bbb6: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/typecheck/atomic-type.test.js` -> 1 test / 1 pass / 0 fail. Probes via
`analyzeSource`: the atomic.md Syntax example clean; `load()` -> int, `store(v)` takes int,
`fetch_add(n)` takes int; string initialiser E4001; `c.store("x")` / `c.fetch_add("x")` E4004;
`fn f(x: atomic)` and `atomic[int, int]` E4010; `c.compare_exchange(1)` E4019; `atomic[int]`
where an int is expected E4004; `atomic[bool]` clean; wrong-arity `let` annotation E4001
(same as `list`/`map`). Before-failure claim re-checked at 8215cb18: `not ok 1`, actual
`['E3008','E4001','E4019','E4019','E4019']` vs `[]`.
