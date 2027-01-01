# WP-4.5.3 review

- **Package:** WP-4.5.3 — Pass to a kernel (typecheck, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ ce92316d — `src/typecheck/check.ts` (`unifyArgument` :485–498 with
  its `allowView` parameter, the call sites :1209 and :1234, `viewArgumentAllowed` :1267–1272,
  `calleeFnDecl` :1243–1261, `unifyBufferViewArgument` :1830–1847, `escapesByName` :1857–1873),
  `tests/stdlib/memory/kernel-view.test.ts`, `CHANGELOG.md:11`
- **Reviewed:** 2027-01-01, round 027, review lane — re-review after the round-022 BLOCK, then a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  ROADMAP-PHASE-4-5.md:15 `4.5 buffer views and lifetimes = high`)
- **Diff note:** `git diff main...ai/phase-4-5` for these paths is empty — main's snapshot
  already carries the same blobs. The review is of the files as they stand on `ai/phase-4-5`
  at head ce92316d.

## Verdict

**BLOCK** — 1 blocker (two shapes of the same gate).

## Prior blockers — both closed

- [fixed] `src/typecheck/check.ts:1267–1272` — the rule is now gated by `viewArgumentAllowed`,
  so the identity function no longer launders a view: `fn id(w: buffer[float]) -> buffer[float]
  { w }` + `fn run(a, v) -> buffer[float] { id(v) }` -> `E4004: Found \`buffer_view[float]\`,
  expected \`buffer[float]\`.`, frontend `[]`. Reproduced at head.
- [fixed] `src/typecheck/check.ts:1209` — the gate is passed only at fn-call argument positions;
  a struct constructor defaults to `allowView = false` (:490): `struct Holder { w:
  buffer[float] }` + `fn f(v) -> Holder { Holder(v) }` -> E4004. Reproduced. The pipe position
  (`v |> kernel`) is E4004 too.

## Findings

- [blocker] `src/typecheck/check.ts:1869` (the gate at :1271) — `escapesByName` marks the
  `object` field of **any** `member` node as a read, so a use of the parameter as the receiver
  of a **method call** is not an escape, and a **write** through the parameter
  (`w.size = 4`, an assignment whose target is a member of `w`) is not an escape either. Both
  are reproducible at head against the compiled `dist/src/typecheck/check.js`, with no
  diagnostic at all:
  - a method that returns the receiver launders the view into an owned `buffer[float]`:
    `impl buffer { fn leak(self: buffer[float]) -> buffer[float] { self } }` +
    `fn k(w: buffer[float]) -> buffer[float] { w.leak() }` +
    `fn run(a: buffer[float], v: buffer_view[float]) -> buffer[float] { k(v) }` ->
    `frontend: []`, `typecheck: []`. That is the round-022 blocker 1 through a path the fix
    does not close; the ownership pass cannot see it either (`let v = bufferView(a, 0, 8)` +
    `let w: buffer[float] = k(v)` + `return w` -> `checkOwnershipSource` `[]`, control
    `return v` -> E6001).
  - a callee that **writes** through the parameter is still treated as read-only:
    `fn k(w: buffer[float]) -> float { w.size = 4  1.0 }` + `k(v)` -> `frontend: []`,
    `typecheck: []`. This contradicts the gate's own comment at :1263–1266 ("whose body only
    reads that parameter, so the borrow cannot leave the call") and the `escapesByName` comment
    at :1857–1861 ("an assignment … count[s] as an escape"). A mutation through the shared
    borrow while the parent is live is exactly the aliasing E6002 forbids, and neither pass
    reports it.
  The gate is the only soundness argument for the rule, and it is bypassable. Fix: treat a
  `member`/`index` whose base is the parameter as an escape when it is the target of an `assign`
  (or is the receiver of a method call, i.e. when the member node is the `callee` of a `call`);
  a declaration-identity or return-type check on the callee would be sturdier than the AST walk.
  Add one negative test case per shape at `tests/stdlib/memory/kernel-view.test.ts`.

Nits (do not block; fix with the blocker if cheap):

- [nit] `src/typecheck/check.ts:1271` — the whole-body name walk is a false rejection for a
  read-only kernel that delegates: `fn helper(w: buffer[float]) -> float { 1.0 }` +
  `fn k(w: buffer[float]) -> float { helper(w) }` + `k(v)` -> E4004. Reproduced. Not a
  soundness issue.
- [nit] `src/typecheck/check.ts:1267–1271` — the gate ignores `decl.async`: an `async fn
  kernel(w: buffer[float]) -> float { 1.0 }` takes a view with no diagnostic, so "the borrow
  cannot leave the call" does not hold for a callee that reads after the caller's frame ends.
- [nit] `src/typecheck/check.ts:1837,1840` — still matched on the type *name* only
  (`"buffer_view"`, `"buffer"`), not on the resolved declaration (unchanged from round 022).
- [nit] `tests/stdlib/memory/kernel-view.test.ts:53–55,73–75` — both kernels have body `1.0`
  and never read the parameter, so the acceptance test never exercises the read-only gate, and
  there is still no negative case for the escapes above. `CHANGELOG.md:11` says "in the argument
  position only", which understates the fix's actual restriction (a same-file fn whose body
  only reads that parameter).

## Scope check

In brief: `src/typecheck/check.ts` only — the one-way view-argument rule, its `allowView` gate
and the pure helper `unifyBufferViewArgument`; `tests/stdlib/memory/kernel-view.test.ts` new;
one `CHANGELOG.md:11` line. No new diagnostic code (E4004 with the existing wording), no
`docs/setu-plan/**` edit, no new dependency, no commented-out code, no TODO. The rule is pure
and deterministic (no state, no map iteration). Out of brief and untouched: the view type
(WP-4.5.1), the borrow rules (4.5.2), the copy counter (4.5.4), the concurrency checks. The
blocker is the completeness of the gate this package added, not a scope breach.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test dist/tests/stdlib/memory/
kernel-view.test.js` -> `# tests 2 / # pass 2 / # fail 0` at head ce92316d; every probe above
runs against the compiled `dist/src/typecheck/check.js` and `dist/src/ownership/check.js` at
the same head.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the roadmap, the round-022 review and
`src/typecheck/check.ts` at head, confirmed both round-022 blockers fixed and returned **BLOCK**
on the same line (`check.ts:1869`, gate at :1271): the method-call receiver and the write
through the parameter are both treated as reads. It reproduced both with `typeCheckSource` at
head, and confirmed both are new (before this rule a `buffer_view` argument to a `buffer[T]`
parameter was E4004 everywhere). This pass reproduced both shapes before recording them.

## Verifier block (quoted)

```
WP-4.5.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/kernel-view.test.ts -> fail (as expected) — exit 1, `# tests 2 / # pass 0 / # fail 2`, first failure `not ok 1 - kernel-view: matmul runs on a view` (`E4004: Found \`buffer_view[float]\`, expected \`buffer[float]\`.` where no diagnostic was expected)
  after:  tests/stdlib/memory/kernel-view.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.5.3.md`, verified 2027-01-01 round 025.)
