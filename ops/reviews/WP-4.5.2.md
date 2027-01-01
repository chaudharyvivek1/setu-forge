# WP-4.5.2 review

- **Package:** WP-4.5.2 — Borrow rules (typecheck, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ 0e68cd6b — `src/ownership/check.ts` (`VIEW_OPERATIONS` :239–242,
  `isViewCall` :1111–1119, `viewOfTemporary` :1121–1126, `reportTemporaryView` :1128–1134, the
  view branch of `borrowOperation` :1138–1143, the calls at :739, :969, :1052, and the module
  comment :44–48), `tests/ownership/view-borrow.test.ts` (177 lines, new), `CHANGELOG.md:9`
- **Reviewed:** 2027-01-01, round 022, review lane — first pass, then a second reviewer pass
  (reviewer sub-agents, high-risk tier, ROADMAP-PHASE-4-5.md:15
  `4.5 buffer views and lifetimes = high`)

## Verdict

**BLOCK** — 2 blockers.

## Findings

- [blocker] `src/ownership/check.ts:1113` — the member branch of `isViewCall` is
  `if (callee.kind === "member") return VIEW_OPERATIONS.includes(callee.name);`: any member
  call named `bufferView`/`buffer_view` on any receiver is taken for the view constructor, with
  no check of the receiver and no check of the argument count. The doc comment right above
  (:1108–1110) promises only the qualified `std.memory.bufferView(parent, ...)`, and the ident
  branch at :1116 does apply the name-resolution guard — the member branch applies nothing.
  Reproduced at head: `let v = a.bufferView(0, 8)` on a `Buffer` local (a program the front end
  accepts with no diagnostics) reports E6001 "the view in `main` is taken of a temporary, which
  is dropped at the end of the statement" — the pass has read `0`, the offset, as the parent
  (:1124, :1141). A valid program is rejected and no borrow is recorded. Fix: in the member
  branch require the receiver to be the module path (`callee.object` ungrouped is `ident "std"`
  or a `member` ending in `memory`) and require `call.args.length === 3` in both branches.
- [blocker] `src/ownership/check.ts:1125` — `viewOfTemporary` decides "temporary" with
  `this.placeOfIdent(parent.value) === null`, but `placeOfIdent` (:437–441) accepts only a bare
  `ident`. A parent that is a projection of a live place — `bufferView(a.x, 0, 8)` or
  `bufferView(a[0], 0, 8)` — is therefore reported E6001 as a view "taken of a temporary", and
  `borrowOperation` (:1142–1143) returns `null` for it, so no shared borrow of `a` is recorded
  at all: a later `a.x = 2` gives no E6002. The pass's own model of a place is wider —
  `basePlaceOf` (:1089–1097) says "`a.x` and `a[i]` are mutations of `a`", and
  `tests/ownership/view-borrow.test.ts:138` relies on it. Reproduced at head:
  `let a: Point = Point.new()` + `let v = bufferView(a.x, 0, 8)` -> E6001 "taken of a
  temporary". Fix: resolve the parent through `basePlaceOf(parent.value)` (or accept a
  projection as a place), and report a temporary only when the parent is a call, literal or
  constructor expression.

Nits (do not block; fix with the blockers if cheap):

- [nit] `src/ownership/check.ts:1138–1143` — no arity check on the view call: `bufferView(a)`,
  `bufferView(a, 0)` and `bufferView(a, 0, 8, 9)` are all a shared borrow of `a`. The borrow
  operations do check `args.length` (:1147, :1153). Fix: `args.length !== 3 -> null`.
- [nit] `src/ownership/check.ts:1132` — the temporary-view detail names the function but not
  the parent expression, and the E6001 record's fix ("Copy the value or shorten the borrow.")
  does not tell an agent what to do about a temporary parent. Fix: name the parent and say
  "bind the parent to a `let` first". No new code needed.
- [nit] `src/ownership/check.ts:969` — the temporary check in `walkCall` is gated on
  `escaping`, so `let v = wrap(bufferView(Buffer.new(), 0, 8))` is not reported (the inner call
  is walked with `escaping = false`, and `walkLet`'s check at :739 looks only at the outermost
  initializer). Verified at head: no diagnostic. Fix: drop the `escaping &&` gate.
- [nit] `tests/ownership/view-borrow.test.ts:56–131` — no case covers the qualified
  `std.memory.bufferView(...)` form the doc comment claims (:1108–1110), none covers a parent
  that is a projection (`a.x`, `a[0]`), and none covers a `bufferView` that resolves to a
  declaration. Those are exactly the two branches with the blockers. Fix: one case each.
- [nit] `src/ownership/check.ts:748–751` — `let s = r` re-homes the borrow but leaves
  `holderDepth` at the old holder's; `exitScope` (:599) compares it with the current depth.
  Benign today (a `let` cannot move a borrow to a shallower binding). Fix: set
  `b.holderDepth = this.depth`.
- [nit] `src/ownership/check.ts:239–242` vs `src/stdlib/memory/view.ts:78` — `VIEW_OPERATIONS`
  carries `buffer_view` but WP-4.5.1 exports only `bufferView`. The snake spelling is the
  checker's own alias (and the brief's). Fix: say so in the doc comment.
- [nit, inherited] The ident branch recognises the constructor only when the name is
  unresolved (`:1116`). That is the pass's existing convention for the free `borrow(x)` /
  `borrow_mut(x)` forms (verified: `borrow(a)` also carries a frontend E3001), so it is not
  held against this package; but the acceptance-test sources therefore all carry an E3001 for
  `bufferView` and the test checks only `result.diagnostics`. Fix (later): recognise the view
  by a declared signature or the qualified module path, and pin the resolved case.
- [nit, inherited] Two escape shapes are accepted for a view because they are accepted for a
  borrow today: a view returned through an if-expression (`enterBlock` walks the value with
  `escaping = false`, `:588`) and a view aliased into an outer binding by assignment
  (`walkAssign`, `:1042`). Verified: `return if true { bufferView(a, 0, 8) } else { … }` -> no
  diagnostic, and `w = v` in an inner block -> no diagnostic; the same two programs with
  `a.borrow()` are also accepted. These are PASS-012 gaps, not introduced here; record them
  against the pass (the brief's acceptance case 3 is only true in its direct form until then).

## Scope check

In brief: `src/ownership/check.ts` — `VIEW_OPERATIONS` (:239–242), `isViewCall` (:1111–1119),
`viewOfTemporary` (:1121–1126), `reportTemporaryView` (:1128–1134) and the view branch in
`borrowOperation` (:1138–1143): a `bufferView(parent, offset, length)` call is a shared borrow
of its parent place, so the existing rules apply — a view of a local returned (E6001, :969), a
view still held after the owner's block ends (E6001, :599), a view of a temporary (E6001,
:739/:1052), a mutation while a view is live (E6002), a move of a viewed parent (E6005), a
view of a parameter may escape. No new diagnostic code: E6001 only, with the plan's record
copied verbatim (brief §5). The module comment records the model at :44–48. One
`CHANGELOG.md` line (CHANGELOG.md:9). No new dependency, no commented-out code, no TODO, no
module-level state added; the new detail strings interpolate only `fnName`, so the pass stays
deterministic and sorted by the existing comparator.

Out of brief: the temporary-view rule (:1121–1134) is not named in brief §3 but acceptance
case 4 ("a view used after the owner is dropped") includes its second shape; read as in scope.
The blockers are the reverse — two valid shapes are reported and one borrow is lost.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/ownership/view-borrow.test.js` -> 2 of 2 pass, 0 fail (re-run at head 0e68cd6b);
the probes above run against the compiled `dist/src/ownership/check.js` at the same head.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given `check.ts`, `view-borrow.test.ts`, `view.ts`, the
brief and the roadmap, returned **BLOCK** with the same two blockers (`check.ts:1113` member
branch; `check.ts:1125` `viewOfTemporary` / `placeOfIdent`), plus the two inherited PASS-012
gaps and the same nits. This pass reproduced both blockers at head before recording them.

## Verifier block (quoted)

```
WP-4.5.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/ownership/view-borrow.test.ts -> fail (as expected) — exit 1, `# tests 2 / # pass 0 / # fail 2`, first failure `not ok 1 - borrow rules: an escaping view reports` (`the view is a borrow of its parent`, `0 !== 1`)
  after:  tests/ownership/view-borrow.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.5.2.md`, verified 2027-01-01 round 019.)

Note on the diff: `git diff main...ai/phase-4-5 -- src/ownership/check.ts` is empty — `main`'s
snapshot already carries the same blob (56a55b5e) via the squashed snapshot commit 6398a96b.
The review is of the file at branch head 0e68cd6b, byte-identical to main's copy.
