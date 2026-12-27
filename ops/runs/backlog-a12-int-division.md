# Backlog A-12 — `int / int` is integer division on every backend

**When:** 2026-12-27. **Gate:** 2,273 tests (2,267 pass, 6 skipped), VERIFY PASSED.

## The contradiction

The A-08 probes found the compiler disagreeing with itself:

| | `9 / 2` |
|---|---|
| the type checker | `int` (`let y: float = 9 / 2` is E4001) |
| the SIR | a separate integer `div` beside `fdiv` |
| the wasm backend | `i64.div_s` → **4** |
| the JavaScript backend | `/` → **4.5** |
| the Python backend | `/` → **4.5** |
| the corpus `ari04-div` | expected **4.5** |

The user chose the integer semantics ("take best option for a performance"): integer division is
the native integer operation, matches the type checker and the SIR, and is what wasm already did.

## The change

- `src/hir/hir.ts` — `HirBinary.intDivision?: true`.
- `src/hir/lower.ts` — `lowerAst(ast, { types })`: a `/` whose recorded type is `int` is marked.
- `src/backend/js/emit.ts` — `Math.trunc(a / b)` for a marked division.
- `src/backend/py/emit.ts` + `src/backend/py/runtime.ts` — the shim's `idiv(a, b)` (truncating
  toward zero; Python's `//` floors, so it cannot be used).
- the types are threaded through the five places that lower a module: `src/build/pipeline.ts`,
  `src/conformance/runner.ts`, `src/conformance/multi-target.ts`, `src/fuzz/targets.ts`,
  `src/gates/compile-gate.ts`.

## Follow-up in the same change

- `tests/fixtures/corpus/core/ari04-div` expects `4` (the comment said "truncates in JavaScript"
  while the expectation said 4.5).
- the teaching example `arith-04-divide-yields-float` → `arith-04-divide-truncates` (3, not 3.5);
  `docs/teaching/examples.jsonl` regenerated.
- the pinned fuzz programs (`tests/fixtures/fuzz/pinned-programs.json`) regenerated — both
  backends now agree on `-1` where they printed `-1.25`.
- new test `tests/typecheck/int-division.test.ts`.

## What is unchanged

float division (`9.0 / 2.0` = 4.5), `%` (truncating remainder, the shim's `mod`), and wasm
(`i64.div_s`).
