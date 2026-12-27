# Audit B-04 — the std.math prelude builtins and `.len()` on Python and TypeScript

**When:** 2026-12-27. **Gate:** 2,317 tests (2,311 pass, 6 skipped), VERIFY PASSED.

`print("abc".len())` printed 3 on JavaScript and failed on Python (AttributeError) and TypeScript
(TypeError); `print(sqrt(4.0))` printed 2 on JavaScript and was a NameError / ReferenceError on
the other two.

- `src/backend/py/emit.ts` + `runtime.ts`: the ten std.math prelude names lower to the shim
  (`sqrt(4.0)` → `__setu.sqrt(4.0)`, `ln` → `math.log`) and `.len()` to `__setu.len(recv)`;
  the shim binds `len, abs, min, max, floor, ceil, round, sqrt, ln, cos, sin` and captures the
  builtins at load, so a Setu `fn abs` cannot shadow them.
- `src/backend/ts/emit.ts` + `runtime.ts`: the same ten names lower to `globalThis.Math.*`,
  `.len()` to `__setu.len(...)`; the shim gained a typed `len`.
- `__setu.len` counts UTF-16 code units, so `"héllo"` is 5 and `"😀"` is 2 on all three targets,
  as JavaScript's `.length` does.
- new test `tests/backend/prelude-py-ts.test.ts` (11 tests) emits each case to js/py/ts and runs
  all three; `tests/backend/py-runtime.test.ts` now expects the emitted `import math as _math`.

## Kept, not hidden

`round(2.5)` is 2 on Python and 3 on JavaScript/TypeScript — the tie-breaking rule is still a
language decision (audit B-05); the test asserts the difference explicitly.
