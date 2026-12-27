# Audit B-06 — integer division by zero is one contract

**When:** 2026-12-27. **Gate:** 2,341 tests (2,335 pass, 6 skipped), VERIFY PASSED.

`print(1 / 0)` printed `Infinity` on JavaScript and TypeScript and raised `ZeroDivisionError` on
Python. The SIR `div` instruction says integer division by zero traps, so the contract is a
runtime error everywhere.

- `src/backend/js/runtime.ts` gains `__setu.idiv(a, b)` and `__setu.mod(a, b)`, both checking the
  divisor first and throwing `RangeError("division by zero")`; `src/backend/js/emit.ts` lowers
  `int / int` to `idiv` (was `__setu.trunc(a / b)`) and `%` to `mod`.
- `src/backend/ts/runtime.ts` gets the same two helpers (inside them `globalThis.Math.trunc`, so a
  `let Math = 1` cannot shadow them) and `src/backend/ts/emit.ts` the same lowering.
- `src/backend/py/runtime.ts`: `_setu_idiv` and `_setu_mod` raise `ZeroDivisionError("division by
  zero")` — the same message as the other shims.
- `%` by zero: both trap (wasm's `i64.rem_s` traps and Python already raised). The corpus cases
  `num05-div-by-zero` and `num06-mod-by-zero` now expect the trap: `tests/conformance/gen-corpus-edge.mjs`
  gained a `trap: true` row and the corpus was regenerated (the other 58 cases unchanged).
- float division is untouched: `1.0 / 0.0` is `Infinity` on JavaScript and TypeScript and raises
  on Python — pinned as-is in the new test.
- new `tests/backend/div-by-zero.test.ts` (8 tests): constant and variable divisors, `%` by zero,
  all run on node, python3 and transpiled TypeScript, requiring a non-zero exit and an error on
  stderr with empty stdout; plus the float pinning and the shim bindings.
- `docs/learn.md` and `docs/guides/errors.md` state the contract.
