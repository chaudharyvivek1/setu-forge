# WP-5.4.2 review

- **Package:** WP-5.4.2 — Ordering annotations (stdlib-sync, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 0d99bbb6 — implementing commit 459e28fd, base 2e6a2b98:
  `src/typecheck/check.ts` (the `memory_order` namespace in `identType` :1094, the member-callee
  branch :1165-1172, `atomicCallType` :1196-1232, the `memory_order` member branch :1860-1868,
  `MEMORY_ORDERINGS`/`MEMORY_ORDER` :1955-1961), `src/frontend/name-resolution.ts:153`
  (`"memory_order"` appended to `PRELUDE_ITEMS`), `tests/typecheck/atomic-ordering.test.ts`
  (new, 127 lines), 8 regenerated `tests/fixtures/name-resolution/*.symbols`, `CHANGELOG.md:7`
  one line. No prior review.
- **Reviewed:** 2027-01-02, round 039, review lane (reviewer sub-agent + lane re-check at head)

## Verdict

**SHIP** — 0 blockers, 4 nits.

## Findings

- [nit] `src/typecheck/check.ts:1167-1168` — the atomic branch returns before
  `this.record(call.callee, memberType)`, so the callee `Member` node of an atomic method call
  is not recorded in the typed view (`typeAt(call.callee)` is `null` for `c.load()`, `fn` for
  `s.len()`; before 459e28fd the atomic call went through `typeOf(call.callee)` and was
  recorded). Nothing consumes it today and the suite is green; record a `fn` type for the
  member in `atomicCallType` (src/typecheck/check.ts:1196) before returning.
- [nit] `src/typecheck/check.ts:1863` — the `memory_order` member branch keys on the object's
  *type*, not on the object being the namespace: `let o = memory_order.relaxed` then
  `o.seq_cst` typechecks, and `c.load(memory_order)` (the namespace itself) typechecks clean
  because `identType` (:1097-1099) gives the namespace the same type as an ordering. Wrong
  accepts of nonsense programs only; valid programs get the right codes. Gate the branch on
  the object ident resolving to the `memory_order` prelude symbol, or give the namespace its
  own type.
- [nit] `src/typecheck/check.ts:1210` — the arity message has a dead branch: `least === most`
  can never hold because `most = least + 1` (:1202-1203). Drop the ternary.
- [nit] `CHANGELOG.md:7` — accurate on every claim (three orderings on load/store/fetch_add,
  E4007/E4004/E4005, omitted argument accepted, typecheck only), but note the runtime gap it
  defers is visible: at head `setuc run` on `c.fetch_add(1, memory_order.relaxed)` emits JS
  with a bare `memory_order` identifier and dies with `ReferenceError` (the same deferred
  backend gap as WP-5.4.1, where `c.fetch_add(1)` dies with `TypeError`). Carry this into
  the WP-5.4.3 brief.

## Scope check

In brief: 459e28fd touches only `src/typecheck/check.ts`, `src/frontend/name-resolution.ts`,
`tests/typecheck/atomic-ordering.test.ts`, the 8 regenerated `.symbols` snapshots and
`CHANGELOG.md:7` — exactly brief §3. `git diff main...ai/phase-4-5 -- docs/setu-plan` is
empty (atomic.md:28 already carries "unless the memory_order argument says otherwise", so the
plan page's doc-update line has nothing to change). No new diagnostic code (E4004, E4005,
E4007, E4019 all pre-exist), no new dependency, no TODO, no commented-out code. Deterministic:
the three orderings are a fixed `ReadonlySet` (:1957); the fixture diffs are pure symbol-id
shifts from appending `memory_order` last in `PRELUDE_ITEMS`. Typecheck-only scope matches
brief §6 (backend emit is WP-5.4.3) and the accepted WP-5.4.1 precedent; `src/sir/instructions.ts`
and `src/sir/verify.ts` keep IR-075's two-operand `atomic_rmw` as brief §3 directs. The call
path refactor (`calleeCallType`, :1165-1172) types ordinary member calls exactly as before;
the 2546-test suite is unchanged and green.

## Verifier block (quoted)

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
          command; `setuc check` on the three memory_order samples -> ok / E4007 / ok
  failed checks: none
```

(`ops/verifies/WP-5.4.2.md`, verified 2027-01-02 round 038; gate at 2349bfa7: 2546 tests,
2538 pass, 0 fail, 8 skipped; determinism byte-identical rebuild `337d769c…`.)

## Lane run

At head 0d99bbb6: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/typecheck/atomic-ordering.test.js` -> 1 test / 1 pass / 0 fail. Probes via
`analyzeSource`: all three orderings on load/store/fetch_add ok; omitted argument ok;
`let o = memory_order.relaxed` (and `let o: memory_order = …`) passed as the argument ok;
`acquire`/`release`/`consume`/`Relaxed` -> E4007; int or string in the ordering position ->
E4004; third argument -> E4005; `c.store()` -> E4005; string value with an ordering -> E4004;
`c.load(memory_order.relaxed)` bound to `string` -> E4001; `"a".load()` -> E4019; a user
`let memory_order: int` shadows the prelude cleanly; `atomic[bool]` with an ordering ok; no
double-reporting.
