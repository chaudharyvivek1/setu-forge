# WP-4.5.3 review

- **Package:** WP-4.5.3 — Pass to a kernel (typecheck, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ d097991b — implementing commit 6f66e9ce: `src/typecheck/check.ts`
  (+39: `unifyBufferViewArgument` :1777–1794, called from `unifyArgument` :487–488),
  `tests/stdlib/memory/kernel-view.test.ts` (new, 154 lines, 2 tests), `CHANGELOG.md:9`
- **Reviewed:** 2027-01-01, round 022, review lane — first pass, then a second reviewer pass
  (independent reviewer sub-agents, high-risk tier, ROADMAP-PHASE-4-5.md:15
  `4.5 buffer views and lifetimes = high`)

## Verdict

**BLOCK** — 2 blockers.

## Findings

- [blocker] `src/typecheck/check.ts:487–488` (rule at :1777–1794) — the rule is applied inside
  `unifyArgument`, i.e. at **every** call argument, and it erases view-ness at the call
  boundary: the callee is typed as taking an owned `buffer[T]` and its result type is derived
  from that, so a view passed in comes back out as an owned `buffer[T]`. Reproduced at head
  (compiled `dist/src/typecheck/check.js`): `fn id(w: buffer[float]) -> buffer[float] { w }` +
  `fn run(a: buffer[float], v: buffer_view[float]) -> buffer[float] { id(v) }` typechecks with
  **no** diagnostic at all (frontend `[]`, typecheck `[]`). The ownership pass cannot see it
  either: `let v = bufferView(a, 0, 8)` + `let w: buffer[float] = id(v)` + `return w` gives
  `checkOwnershipSource` -> `[]`, while the control `return v` gives `E6001` — the borrow is
  laundered through the call and the view outlives its parent with no diagnostic. That is the
  false acceptance `docs/setu-plan/02-compiler/passes/type-checker.md` (Invariants) puts above
  every other work: "The pass never accepts a program it should reject; a false acceptance is
  a soundness bug." Fix: do not let the coercion erase view-ness — e.g. restrict the rule to
  callees that cannot return or store the parameter (a kernel that only reads), or make the
  parameter a borrow type / `buffer_view[T]` so the ownership pass sees the flow; the rule as
  written (one-way, argument position only) is not sound on its own.
- [blocker] `src/typecheck/check.ts:1174` — `structCtorType` checks struct fields through the
  same `unifyArgument`, so the rule also fires for struct constructors: `struct Holder { w:
  buffer[float] }` + `fn f(v: buffer_view[float]) -> Holder { Holder(v) }` typechecks with no
  diagnostic (reproduced at head). A shared borrow is stored into an owned field with no
  lifetime, and the brief's scope line is "where a **call** expects an owned buffer" — a
  constructor is not a kernel call. The doc comment at :478–479 ("lives here only, in the
  argument position") and `CHANGELOG.md:9` ("in the argument position only") do not hold. Fix:
  gate the rule to fn/task call parameters (an explicit position flag on `unifyArgument`) and
  never apply it to a struct field.

Nits (do not block; fix with the blockers if cheap):

- [nit] `src/typecheck/check.ts:1784,1787` — the match is by type *name* only (`"buffer_view"`,
  `"buffer"`) with no declaration identity; the language has no builtin `buffer` type, so any
  user struct pair named `buffer[T]` / `buffer_view[T]` is silently cross-accepted — the
  acceptance test itself declares exactly those (`tests/stdlib/memory/kernel-view.test.ts:44,48`).
  Fix: key the rule on the declaration the checker resolves, not on the string.
- [nit] `src/typecheck/check.ts:1512,1537,1290` — the pipe operands and builtin arguments inherit
  the rule too (`v |> k` with `k(w: buffer[float])` is accepted, reproduced). A pipe is a call
  argument and defensible; record it in the comment. A builtin taking `buffer[T]` would be too.
- [nit] `tests/stdlib/memory/kernel-view.test.ts:85–112` — the runtime half (`matVec`) is plain
  JS over WP-4.5.1's `bufferView` and would pass unchanged before this diff; the Setu `matmul`
  in `KERNEL_SOURCE` (:53) has body `1.0` and is never executed. The "fails before / passes
  after" evidence is the type-check half only. Fix: say so in the test header.
- [nit] `tests/stdlib/memory/kernel-view.test.ts` — no negative test for the escape the two
  blockers describe (identity function returning its parameter, struct field of `buffer[T]`).
  Fix: one case each with the blockers.

## Scope check

In brief: `src/typecheck/check.ts` (`unifyBufferViewArgument` :1777–1794 and its call in
`unifyArgument` :487–488) — a one-way rule, wrong element type stays E4004 with the existing
wording, `buffer[T]` where `buffer_view[T]` is expected stays E4004; no new diagnostic code
(brief §5); `tests/stdlib/memory/kernel-view.test.ts` new; one `CHANGELOG.md:9` line; no
`docs/setu-plan/**` edit; no new dependency, no commented-out code, no TODO; the function is
pure and deterministic (no state, no map iteration). No matmul/gemm kernel exists in `src/` or
`tests/` — the brief's note is confirmed and recorded in the test header; nothing adds a kernel
library.

Out of brief: the struct-field acceptance at `check.ts:1174` (blocker 2) goes past "where a
call expects an owned buffer"; the pipe/builtin positions follow by construction.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/memory/kernel-view.test.js` -> 2 of 2 pass, 0 fail at head d097991b; the
probes above run against the compiled `dist/src/typecheck/check.js` and
`dist/src/ownership/check.js` at the same head.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the diff of 6f66e9ce, the brief, the roadmap and
`src/typecheck/check.ts` at head, returned **BLOCK** with the same two blockers
(`check.ts:487` / :1793 — view-ness erased at the call boundary, `id(v)` laundered into an
owned `buffer[float]` with no E6001; `check.ts:1174` — struct fields accept a view) plus the
name-only matching (`check.ts:1784,1787`) and the read-only/mutation concern (`check.ts:1793` —
the rule records nothing about the callee mutating or returning the parameter). This pass
reproduced the identity-function leak and the struct-constructor acceptance at head before
recording them.

## Verifier block (quoted)

```
WP-4.5.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/kernel-view.test.ts -> fail (as expected) — exit 1,
          `# tests 2 / # pass 0 / # fail 2`, first failure `not ok 1 - kernel-view: matmul runs
          on a view` (`Found \`buffer_view[float]\`, expected \`buffer[float]\`.`, E4004)
  after:  tests/stdlib/memory/kernel-view.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.5.3.md`, verified 2027-01-01 round 020.)
