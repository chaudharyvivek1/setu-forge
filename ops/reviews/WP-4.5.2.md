# WP-4.5.2 review

- **Package:** WP-4.5.2 — Borrow rules (typecheck, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ ce92316d — `src/ownership/check.ts` (`VIEW_OPERATIONS` :239–242,
  `isViewCall` :1114–1126, `viewOfTemporary` :1131–1136, `reportTemporaryView` :1138–1144, the
  view branch of `borrowOperation` :1146–1154, the call sites :739, :969, :1052),
  `tests/ownership/view-borrow.test.ts`, `CHANGELOG.md:12`
- **Reviewed:** 2027-01-01, round 027, review lane — re-review after the round-022 BLOCK, then a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  ROADMAP-PHASE-4-5.md:15 `4.5 buffer views and lifetimes = high`)
- **Diff note:** `git diff main...ai/phase-4-5` for these paths is empty — main's snapshot
  already carries the same blobs. The review is of the files as they stand on `ai/phase-4-5`
  at head ce92316d.

## Verdict

**BLOCK** — 1 blocker.

## Prior blockers — both closed

- [fixed] `src/ownership/check.ts:1114–1126` — `isViewCall` now requires three arguments
  (:1115) and, for a member call, a receiver on the module path (:1119–1121). Reproduced at
  head: `let v = a.bufferView(0, 8)` on a `Buffer` local -> no diagnostic, `borrows: 0`
  (the round-022 false E6001 is gone); a user 3-argument method `a.bufferView(0, 8, 1)` -> no
  diagnostic; `bufferView(a, 0)` and `bufferView(a, 0, 8, 9)` -> no diagnostic, `borrows: 0`.
- [fixed] `src/ownership/check.ts:1131–1136` — `viewOfTemporary` and the view borrow resolve
  the parent through `basePlaceOf`, so a projection is a place. Reproduced at head:
  `let v = bufferView(a.x, 0, 8)` + `a.x = Buffer.new()` -> `E6002: \`a\` is assigned in
  \`main\` while \`v\` holds a shared borrow of it.`, `borrows: 1` (the round-022 false E6001 and
  the lost borrow are gone); `let v = bufferView(Buffer.new(), 0, 8)` still -> E6001 "taken of
  a temporary".

## Findings

- [blocker] `src/ownership/check.ts:1121` — the receiver check added by the fix stops one step
  short: `return receiver.kind === "member" && receiver.name === "memory";` accepts **any**
  `<expr>.memory.bufferView(...)`, without checking that the object of the `memory` member is
  `std`. The doc comment right above (:1108–1113) promises "a member call is the constructor
  only on the `std.memory` module path". Reproduced at head (compiled
  `dist/src/ownership/check.js`): a front-end-clean program (`frontendDiagnostics: []`) with
  `struct Holder { memory: Buffer }` and a `Buffer` method `bufferView(self: Buffer, a: Buffer,
  o: int, l: int) -> Buffer`, called as `let v = x.memory.bufferView(a, 0, 8)` followed by
  `a.size = 4`, is rejected with `E6002: \`a\` is assigned in \`main\` while \`v\` holds a shared
  borrow of it.` (and `x.memory.bufferView(Buffer.new(), 0, 8)` with the temporary-view E6001).
  The call is an ordinary method call on a field; no borrow exists. Fix: require the whole
  path — `receiver.kind === "member" && receiver.name === "memory" && ungroup(receiver.object)
  .kind === "ident" && receiver.object.name === "std"` — and drop the bare-`std` branch at
  :1120, which takes `std.bufferView(a, 0, 8)` for the constructor as well (`std.bufferView` is
  not the constructor path; reproduced: `std.bufferView(a, 0, 8)` + `a.size = 4` -> E6002).

Nits (do not block; fix with the blocker if cheap):

- [nit, inherited] `src/ownership/check.ts:969` — `viewOfTemporary` is consulted only when
  `escaping &&` at the call site, and `enterBlock` walks a block's value with `escaping = false`
  (:588), so a temporary view nested inside another expression is never reported:
  `let v: View = wrap(bufferView(Buffer.new(), 0, 8))` and `let v = if true { bufferView(
  Buffer.new(), 0, 8) } else { Buffer.new() }` both give `[]` at head. The same two programs
  with `borrow(a)` are also accepted, so this is the PASS-012 gap the round-022 review already
  recorded, not introduced here; record it against the pass.
- [nit] `src/ownership/check.ts:1134` and `:1150` — the parent is taken as `args[0]` without
  reading `arg.name`; a named-argument call `bufferView(length: 8, offset: 0, parent: a)` on a
  live `a` reports E6001 "taken of a temporary" (the literal `8` is read as the parent).
  Reproduced. Fix: prefer the argument named `parent`, else `args[0]`.
- [nit] `tests/ownership/view-borrow.test.ts` — no case for the qualified
  `std.memory.bufferView(...)` form the doc comment claims (:1108–1113), none for a projection
  parent (`a.x`), none for a name that resolves to a declaration, none for the nested temporary
  view above. One case each, with the blocker.

## Scope check

In brief: `src/ownership/check.ts` only (`VIEW_OPERATIONS`, `isViewCall`, `viewOfTemporary`,
`reportTemporaryView`, the view branch of `borrowOperation`), `tests/ownership/view-borrow.test.ts`
and one `CHANGELOG.md:12` line. No new diagnostic code (E6001 only, the plan's record copied
verbatim), no `docs/setu-plan/**` edit, no new dependency, no commented-out code, no TODO; the
new detail strings interpolate only `fnName`, so the pass stays deterministic. Out of brief and
untouched: the view type (WP-4.5.1), the kernel view rule (WP-4.5.3), the copy counter (4.5.4),
the phase 5 concurrency checks. The blocker is a false rejection inside the receiver check the
fix added, not a scope breach.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test dist/tests/ownership/
view-borrow.test.js` -> `# tests 2 / # pass 2 / # fail 0` at head ce92316d; the probes above run
against the compiled `dist/src/ownership/check.js` at the same head.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given `src/ownership/check.ts`, `view-borrow.test.ts`, the
brief and the roadmap, confirmed both round-022 blockers fixed and returned **BLOCK** on the
receiver check at `check.ts:1121` (`<expr>.memory.bufferView(...)` taken for the constructor,
front-end-clean program rejected), plus the inherited nested-temporary gap (:969), the
named-argument misread (:1134) and the missing test cases. This pass reproduced the blocker at
head before recording it.

## Verifier block (quoted)

```
WP-4.5.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/ownership/view-borrow.test.ts -> fail (as expected) — exit 1, `# tests 2 / # pass 0 / # fail 2`, first failure `not ok 1 - borrow rules: an escaping view reports` (`the view is a borrow of its parent`, `0 !== 1`)
  after:  tests/ownership/view-borrow.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.5.2.md`, verified 2027-01-01 round 025.)
