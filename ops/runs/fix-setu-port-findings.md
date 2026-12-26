# fix/setu-port-findings — the RagForge port fixes

**Branch:** `fix/setu-port-findings` — two commits by Vivek Chaudhary, merged into `main`.
**What it is:** the fixes for what a real port to Setu (RagForge) hit, plus the benchmark
improvement that followed.

| Commit | What it fixed |
|---|---|
| `3de2935` | **Struct constructors type-check.** `Point(1, 2)` was `E4018` "Cannot call a non-function" everywhere; the checker now types a struct name in callee position as the struct's constructor — fields in declaration order are the parameters (`E4005` count, `E4004` type). **`.len()` on a list and a string.** Was `E4019` in the checker and a `TypeError` at run time; now typed `fn() -> int` and lowered to a new runtime `len` helper (a struct's own `len` method still wins). |
| `acdee55` | **Bitwise operators** `&` `|` `^` `<<` `>>` `>>>` — lexer (incl. `>>>`), parser precedence (shift > relational > equality > `&` > `^` > `|`), type checker (int operands → int), JS emitter. **`std.math` prelude** — `abs`, `min`, `max`, `floor`, `ceil`, `round`, `sqrt`, `ln`, `cos`, `sin` typed `float -> float` (`min`/`max` two args), lowered to `Math.*` (`ln` → `Math.log`). |

## The benchmark

The branch's commit message records the numbers the port measured: geometric mean
**29.66× → 2.33×** against the JavaScript baseline, `mulberry32` 35 726× → ~1–4×,
`gaussian` 6 813× → 0.61×, `quantize_int8` 9.26× → 1.86×. Those are the RagForge port's own
measurements (its `setu/FINDINGS.md`, findings F1, F2, F3, F16), not a number this repository
computes — the repository's own benchmarks are `src/benchmark/` (per-target perf, rebuild,
token, long-task).

## Verification on this branch

- `npm run build && npm test` — 2,169 tests, 2,163 pass, 6 skipped, 0 fail.
- `bash tools/verify.sh` — VERIFY PASSED (typecheck, build, tests, docs, determinism).
- Smoke test: `Point(1, 2)` prints 3; `7 & 3` → 3, `1 << 4` → 16, `5 | 2` → 7, `10 >>> 1` → 5;
  `[1, 2, 3].len()` → 3, `"hello".len()` → 5; `abs(-3.5)` → 3.5, `max(2.0, 5.0)` → 5.

## What the branch also updated

- `docs/guides/pitfalls.md` — the struct constructor is no longer a false positive, the
  structs/enums row of the summary table says `Point(1, 2)` and `Colour.Red` work.
- `docs/teaching/examples.jsonl` + `tools/gen-teaching-set.mjs` — the 15 struct examples drop
  the recorded `E4018`; `docs/teaching/README.md` narrows `E4018` to the prelude constructors.
- `tests/backend/js-emit.test.ts` — the "operator with no mapping" test now uses `**` (`^` is a
  real operator); the `name-resolution` `.symbols` snapshots are regenerated for the new
  prelude items.
