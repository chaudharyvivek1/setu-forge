# WP-4.5.3 review

- **Package:** WP-4.5.3 — Pass to a kernel (typecheck, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ 920d1c22 — implementing commit 56ca42d6, fix rounds 2 at 738feb29 and
  3 at 99ee0b31: `src/typecheck/check.ts` (`viewArgumentAllowed` :1268–1278, `isFieldRead`
  :1284–1287, `fieldReadType` :1291–1309, `escapesByName` :1904–1933, `namesIdent` :1935–1941,
  `isBaseOfName` :1943–1952), `tests/stdlib/memory/kernel-view.test.ts` (3 tests),
  `CHANGELOG.md:13`
- **Reviewed:** 2027-01-01, round 033, review lane — re-review after the round-028 BLOCK, with a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  `ops/ROADMAP-PHASE-4-5.md` `4.5 buffer views and lifetimes = high`)
- **Diff note:** `git diff main...ai/phase-4-5` for these paths is empty — main's snapshot
  already carries the same blobs. The review is of the files as they stand on `ai/phase-4-5`
  at head 920d1c22.

## Verdict

**BLOCK** — 1 blocker: a data field whose *type* is itself a `buffer[…]` / `buffer_view[…]` is
still a read-only use, so a callee can return an owned buffer off the borrowed view.

## Prior blockers — closed

- [fixed] `src/typecheck/check.ts:1925` — a member on the parameter is a read only when
  `isFieldRead(node)` is true, and `fieldReadType` (:1291) refuses a step that names a method
  (:1306). Reproduced at head with `node dist/src/main.js check`: `let f = w.leak; f()` in the
  callee gives `error[E4004]: Type mismatch in argument … Found \`buffer_view[float]\`, expected
  \`buffer[float]\`.` The round-028 method-value shape is closed.
- [fixed] `src/typecheck/check.ts:1917` — a `lambda` or nested `fnDecl` that names the parameter
  is an escape (`namesIdent`, :1935). Reproduced at head: `fn k(w: buffer[float]) -> fn() -> int
  { fn() { w.size } }` + `k(v)` gives E4004. The round-028 capture shape is closed.
- Also closed at head: `w.leak` returned as a value, `let f = w.leak` never called, `(w).leak()`
  through a group, and the named-argument path (`k(b: v)` maps through `target` at :1234).

## Findings

- [blocker] `src/typecheck/check.ts:1308` (via `isFieldRead` :1286, `fieldReadType` :1291–1309,
  the escape rule at :1925) — `fieldReadType` returns the field's type but never inspects it, so
  a data field whose type is itself a reference-bearing type is classified as a read-only use.
  `fn k(w: buffer[float]) -> buffer[float] { w.data }` with `k(v)` is accepted with **0
  diagnostics**, and so is the `buffer_view` form. Reproduced at head with
  `node dist/src/main.js check` (`ok (0 diagnostics)`; `build --target js` also accepts):

  ```
  struct buffer[T] {
    size: int
    data: buffer[float]
  }

  struct buffer_view[T] {
    offset: int
    length: int
  }

  fn k(w: buffer[float]) -> buffer[float] { w.data }

  fn run(a: buffer[float], v: buffer_view[float]) -> buffer[float] { k(v) }
  ```

  This is the same laundering class as the round-028 blockers: `k` returns an owned
  `buffer[float]` derived from the borrowed view, which is exactly what the gate's own contract
  at :1263–1267 ("the body only reads that parameter, so the borrow cannot leave the call")
  and the escape list at :1897–1901 ("a returned value … count as an escape") forbid. The
  previous round closed the method value (`w.leak`) and the closure capture; a data field of a
  reference type is the third way out. `buffer` and `buffer_view` are user-declared structs
  here (there is no builtin `buffer` in `src/typecheck`), so the shape is ordinary source. Fix:
  in `fieldReadType`, after `const field = info.fields.get(memberName)` (:1307), return `null`
  when the resolved field type is a named `buffer` / `buffer_view` (better: any type that can
  carry a borrow — a named struct, `bytes`, `string`, a `fn` type), so the read becomes an
  escape and the gate rejects; add one negative case to
  `tests/stdlib/memory/kernel-view.test.ts`.

Nits (do not block; fix with the blocker if cheap):

- [nit] `src/typecheck/check.ts:1307–1308` — the same hole accepts `w.raw: bytes`,
  `w.name: string`, `w.cb: fn() -> int` returned from the callee (0 diagnostics at head); the
  same "field type must be a value type" check closes them.
- [nit] `src/typecheck/check.ts:1867–1885` — the rule still matches the type *name* only
  (`"buffer_view"`, `"buffer"`), not the resolved declaration.
- [nit] `src/typecheck/check.ts:1268–1278` — the gate still ignores `decl.async`, and
  `calleeFnDecl` returns `null` for tasks and impl methods, so those positions stay E4004.
- [nit] `tests/stdlib/memory/kernel-view.test.ts:156–231` — the escape section covers the method
  call, the write-through, the method value and the lambda capture only; nothing covers a field
  read whose field type carries the borrow out.

## Scope check

In brief: `src/typecheck/check.ts` only — the one-way view-argument rule, its `allowView` gate
and the pure helpers `unifyBufferViewArgument`, `calleeFnDecl`, `viewArgumentAllowed`,
`escapesByName`, `namesIdent`, `isFieldRead`, `fieldReadType`, `isBaseOfName`;
`tests/stdlib/memory/kernel-view.test.ts` (3 tests, 244 lines); one `CHANGELOG.md:13` line. No
new diagnostic code (E4004 with the existing wording), no `docs/setu-plan/**` edit, no new
dependency, no commented-out code, no TODO. The rule stays confined to the argument position
(`allowView` defaults to false at :490) and one-way only. Out of brief and untouched: the view
type (WP-4.5.1), the borrow rule (WP-4.5.2), the copy counter (WP-4.5.4), the phase 5 work.

## Verifier block (quoted)

```
WP-4.5.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/memory/kernel-view.test.ts -> fail (as expected) — worktree at 065a8909 with the test file from 99ee0b31, `npx tsc -p tsconfig.json` exit 0, `node --test dist/tests/stdlib/memory/kernel-view.test.js` -> exit 1, `# tests 3 / # pass 2 / # fail 1`, first failure `not ok 3 - kernel-view: a callee that lets the borrow escape is E4004` (AssertionError: Expected values to be strictly deep-equal)
  after:  tests/stdlib/memory/kernel-view.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

(`ops/verifies/WP-4.5.3.md`, verified 2027-01-01 round 031.)

## Lane run

`npx tsc -p tsconfig.json` -> exit 0; `node --test dist/tests/stdlib/memory/kernel-view.test.js`
-> exit 0, `# tests 3 / # pass 3 / # fail 0` at head 920d1c22. Probes with
`node dist/src/main.js check`: the two round-028 shapes -> E4004; the `w.data` field shape and
the `w.inner: buffer_view[float]` shape -> `ok (0 diagnostics)` (the blocker above).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the round-028 review and the files at
`ai/phase-4-5`, built the compiler and returned **BLOCK** on the same point
(`src/typecheck/check.ts:1307–1308`, via `isFieldRead` :1284 and `fieldReadType` :1291). It
confirmed both round-028 blockers closed and reproduced the field-read shape at 0 diagnostics,
also through a field chain (`w.inner.data`), through a named argument, and with the field value
passed on to another call. Its judgement on blocker vs nit: the shape is ordinary user code
(`buffer` and `buffer_view` are user-declared structs in this language), it is the same
laundering class as round 028, and the fix is a few lines in the function the fix round already
touched. Its nits (`bytes`/`string`/`fn` fields, the name-only match, the missing test case) are
folded in above.
