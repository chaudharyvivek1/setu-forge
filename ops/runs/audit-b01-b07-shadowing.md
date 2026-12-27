# Audit B-01 and B-07 — a user function shadows a builtin, and a user `Math` breaks integer division

**When:** 2026-12-27. **Gate:** 2,325 tests (2,319 pass, 6 skipped), VERIFY PASSED.

## B-01 — the JavaScript emitter picked a builtin by spelling

`fn round(x: float) -> int { return 99 }` then `print(round(2.5))` printed 3 on JavaScript
(Math.round) and 99 on Python and TypeScript. The emitter mapped a call by the callee's name
alone (`MATH_BUILTINS[node.callee.name]`).

- `src/hir/hir.ts`: `HirCall.preludeCall?: true`.
- `src/hir/lower.ts`: `lowerAst(ast, { types, resolution })` reads PASS-006's binding
  (`symbol.kind === "preludeItem"`) and marks a genuine prelude call.
- `src/backend/js/emit.ts`: the `Math.*` lowering runs only when `preludeCall === true`.
- the five places that lower a module now pass the resolution they already hold
  (`build/pipeline.ts`, `conformance/runner.ts`, `conformance/multi-target.ts`,
  `gates/compile-gate.ts`, `fuzz/targets.ts`); the option is optional and falls back to the old
  spelling when absent.

## B-07 — a user binding named `Math` broke `9 / 2`

The integer-division lowering emitted `Math.trunc(a / b)`; `let Math = 1` shadowed it and the
module crashed. The JavaScript shim now carries `trunc, abs, min, max, floor, ceil, round, sqrt,
ln, cos, sin` and the emitter writes `__setu.trunc(a / b)` / `__setu.round(x)`; the shim reaches
the Math object through `globalThis.Math` (the shim is emitted at the top of the module, where a
bare `Math` would hit the user binding's TDZ).

## The conflict with B-04, fixed here

B-04 (merged just before) gave the Python and TypeScript emitters a spelling-based math mapping,
so with both merged a user `fn round` was lowered to the builtin on those two targets as well.
Both emitters now honour `preludeCall` too — the user's function runs on all three targets — and
the B-04 test that asserted the JavaScript `Math.*` text now asserts the shim lowering
(`__setu.sqrt`, `__setu.ln`, `__setu.len`).

## Tests

- new `tests/backend/js-shadowing.test.ts` (8 tests): the HIR marker, `fn round`, `fn abs/min/max`,
  `let Math` at module level, in a function and in a block, unshadowed builtins still correct.
- `tests/typecheck/int-division.test.ts` and `tests/backend/js-types.test.ts` updated for the
  `__setu.trunc` text.

## Left, documented by the sub-agent

Other emitted globals are still shadowable (`Array.isArray`, `new Error`, the shim's
`Object/Array/Number/JSON/Map/Set/console`, `globalThis`); `let __setu` or `let print` still gives
a duplicate-declaration SyntaxError with no diagnostic.
