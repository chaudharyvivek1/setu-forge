# `abs`, `min` and `max` take an int as well as a float

**When:** 2026-12-27. **Gate:** 2,278 tests (2,272 pass, 6 skipped), VERIFY PASSED.

## What was wrong

std.math (STD-005) says "integer and float maths", but the prelude's numeric builtins were
float-only: `abs(-3)` was **E4004 Type mismatch in argument**, and `min(2, 5)` too. Only
`abs(-3.0)` and `min(2.0, 5.0)` checked.

## The fix

- `src/typecheck/env.ts`: `abs`, `min` and `max` are declared with a type parameter `T`
  (`fn(T) -> T` / `fn(T, T) -> T`) and a `numeric: true` flag; the float-only functions
  (`floor`, `ceil`, `round`, `sqrt`, `ln`, `cos`, `sin`) are unchanged.
- `src/typecheck/check.ts`: a builtin call instantiates the builtin's type per call, so the
  checker binds `T` to the argument's type — `abs(-3)` is `int`, `abs(-3.5)` is `float` — and
  a non-numeric argument is still E4004 (checked on the resolved parameter).
- new test `tests/typecheck/std-math-int.test.ts`: int and float calls are clean, `let x: int =
  abs(-7)` is clean while `let y: float = abs(-7)` is E4001, `abs("x")` and `min(1, 2.5)` are
  E4004.

The backends needed no change: `Math.abs` / `Math.min` / `Math.max` and Python's `abs` / `min` /
`max` already work on both numbers.

## Still open

the 63 stdlib modules are not importable (`import "std/math" as math` is E3005 — no module file);
only the prelude functions above exist.
