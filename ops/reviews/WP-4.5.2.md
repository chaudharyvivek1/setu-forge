# WP-4.5.2 review

- **Package:** WP-4.5.2 — Borrow rules (typecheck, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ cc3fa765 — implementing commit 7af155ba, fix round 2 at 7d9e8d7e:
  `src/ownership/check.ts` (`VIEW_OPERATIONS` :239–242, `isViewCall` :1114–1127,
  `viewOfTemporary` :1132–1136, `reportTemporaryView` :1138–1144, the view branch of
  `borrowOperation` :1146–1155, the call sites :739, :969, :1052),
  `tests/ownership/view-borrow.test.ts` (214 lines, 3 tests), `CHANGELOG.md:14`
- **Reviewed:** 2027-01-01, round 028, review lane — re-review after the round-027 BLOCK, with a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  `ops/ROADMAP-PHASE-4-5.md` `4.5 buffer views and lifetimes = high`)
- **Diff note:** `git diff main...ai/phase-4-5` for these paths is empty — main's snapshot
  already carries the same blobs. The review is of the files as they stand on `ai/phase-4-5`
  at head cc3fa765.

## Verdict

**SHIP** — 0 blockers. The round-027 blocker is closed at head; the nits below do not block.

## Findings

- [nit] `src/ownership/check.ts:1120–1122` — the qualified path is matched on identifier
  **names** only (`receiver.name === "memory"`, `module.name === "std"`), with no resolution
  check, so a file that binds its own `std` (a local, a parameter, an import alias) still has
  its `std.memory.bufferView(...)` taken for the constructor. The unqualified branch does check
  (`:1126`). Fix: require `symbolIdAt(this.resolution, module.span) === null`.

- [nit] `src/ownership/check.ts:786–793` (inherited) — `reportEscapingBorrow` emits E6001
  without consulting `place.param` (contrast `takeBorrow` at :559–567), so
  `fn f(p: Buffer) -> View { let v = bufferView(p, 0, 8); return v }` reports E6001 "`p` is a
  local of `f`" while `return bufferView(p, 0, 8)` is accepted — reproduced at head. The same
  asymmetry holds for `borrow(p)` (inherited from PASS-012, not introduced here).
  `tests/ownership/view-borrow.test.ts:161–165` pins the direct form only.

- [nit] `src/ownership/check.ts:1149–1154` — the view branch resolves the parent with
  `basePlaceOf`, the borrow operations with `placeOfIdent` (:1159, :1169). So
  `let v = bufferView(a.x, 0, 8); a.y = 1` reports E6002 (a write to an unrelated field of the
  base place) where `borrow(a.x)` is not a borrow at all. Conservative direction; record the
  divergence or carry the projection in the `Borrow` record.

- [nit, inherited] `src/ownership/check.ts:969` — `viewOfTemporary` is consulted only when
  `escaping &&`, so a temporary view nested in another expression
  (`let v: View = wrap(bufferView(Buffer.new(), 0, 8))`) is not reported; same for `borrow(a)`
  — the PASS-012 gap already recorded in round 022.

- [nit] `src/ownership/check.ts:1134`, `:1150` — the parent is `args[0]` without reading
  `arg.name`: a named-argument call `bufferView(length: 8, offset: 0, parent: a)` reads the
  literal as the parent. Carried over from round 027.

- [nit] `src/ownership/check.ts:1115` — the 3-argument arity is right for
  `src/stdlib/memory/view.ts:80` (`bufferView(parent, offset, length)`) but is a hard-coded
  copy of it; if the constructor ever gains a default, the pass would silently stop tracking
  the view.

## The round-027 blocker — resolved

`src/ownership/check.ts:1120–1122` now requires the whole path
(`receiver.kind === "member" && receiver.name === "memory"` and
`module.kind === "ident" && module.name === "std"`), and the bare-`std` branch is gone.
Confirmed at head (compiled `dist/src/ownership/check.js` and `setuc check`): `x.memory.bufferView(a, 0, 8)`
-> `[]`, `borrows: 0`; `std.bufferView(a, 0, 8)` -> `[]`, `borrows: 0`;
`std.memory.bufferView(a, 0, 8)` + `a.size = 4` -> `E6002`, `borrows: 1`. The three tests of
`tests/ownership/view-borrow.test.ts` cover the qualified form, the two rejected forms and the
four acceptance cases.

## Scope check

In brief: `src/ownership/check.ts` only (`VIEW_OPERATIONS`, `isViewCall`, `viewOfTemporary`,
`reportTemporaryView`, the view branch of `borrowOperation`), `tests/ownership/view-borrow.test.ts`
(3 tests), one `CHANGELOG.md:14` line. No new diagnostic code (E6001/E6002/E6005 only, the
plan's records verbatim), no `docs/setu-plan/**` edit, no new dependency, no commented-out
code, no TODO; the new detail strings interpolate only `fnName`, so the pass stays
deterministic. Out of brief and untouched: the view type (WP-4.5.1), the kernel view rule
(WP-4.5.3), the copy counter (WP-4.5.4), the phase 5 concurrency checks. A view behaves exactly
as `borrow(a)` in every shape probed at head (returned, assigned out of block, mutated, moved,
of a temporary, of a view, in a list literal, in a struct field) — same code in each case, the
shared gaps included.

## Verifier block (quoted)

```
WP-4.5.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/ownership/view-borrow.test.ts -> fail (as expected) — exit 1, `# tests 3 / # pass 2 / # fail 1`, first failure `not ok 3 - borrow rules: only std.memory.bufferView is the view constructor` (deepStrictEqual: ['E6002'] vs [])
  after:  tests/ownership/view-borrow.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.5.2.md`, verified 2027-01-01 round 028, third verify pass after fix round 2.)

## Lane run

`npx tsc -p tsconfig.json` -> exit 0; `node --test dist/tests/ownership/view-borrow.test.js`
-> exit 0, `# tests 3 / # pass 3 / # fail 0` at head cc3fa765.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the round-027 BLOCK, the fix history and the
files at `ai/phase-4-5` @ cc3fa765, returned **SHIP** — both prior blockers fixed at
`src/ownership/check.ts:1115` and :1117–1126, the four acceptance cases and the E6002/E6005
cases traced through the pass, no TODO, no timestamp or randomness in the new code. Its nits
(name-only `std.memory` match, the parameter-binding asymmetry, the `basePlaceOf` divergence,
the arity copy) are folded in above.

## History

Round 022 first pass + second pass: **BLOCK** (isViewCall took any `.bufferView` call for the
constructor; viewOfTemporary lost the borrow for a projection parent). Round 027: **BLOCK** on
`src/ownership/check.ts:1121` (any `<expr>.memory.bufferView(...)` taken for the constructor,
plus bare `std.bufferView`). Fixed at 7d9e8d7e (fix round 2), re-verified in round 028,
re-reviewed here: **SHIP**.
