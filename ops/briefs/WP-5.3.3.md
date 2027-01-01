# Brief — WP-5.3.3: Parallel reduction

**Package:** WP-5.3.3 · area numeric · phase 5 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.3.3.md (added on main by `eff2daae`, round 13; not yet on ai/phase-4-5).
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md, 01-language/reference/parallel-for.md and atomic.md, 03-stdlib/sync.md, 04-backends/*.md, the seed.

## 1. Goal
Parallel dot products for vector-matrix.

Branch mission (plan page): "Split the output rows of matmul across the pool, with the same
numeric result as the single-threaded kernel."
Seed dependencies: 3.2, 5.2. Seed metric: Kernels 1. Seed acceptance: "Parity within 1e-5."

## 2. Spec quotes
- "Parallel dot products for vector-matrix." — WP-5.3.3.md (Scope)
- "Parity within 1e-5." — WP-5.3.3.md (Acceptance); "The change has a test that fails before it and passes after it."; "The docs page for the changed behaviour is updated in the same pull request."
- "The code, the test, the doc update and a changelog line." — WP-5.3.3.md (Outputs)
- "| 5.3 parallel matmul | high | WP-5.3.1 - WP-5.3.4 |" — ops/ROADMAP-PHASE-4-5.md (The packages); "high = memory safety, threads, mmap" (Risk tiers)
- "The body may only write to distinct indices; a shared write is rejected by the checker." ("rejected (E6021)") — parallel-for.md (LANG-084): a reduction has one accumulator, so the partials must be per-worker and summed after the join
- "Atomic operations are sequentially consistent unless the memory_order argument says
  otherwise." — 01-language/reference/atomic.md (LANG-077)
- "Every function that can fail returns Result, never a panic." — 03-stdlib/sync.md (Acceptance checks)

## 3. Files to touch
- `src/stdlib/num/reduce.ts` — new file: the parallel dot product and vector-matrix reduction over the WP-5.2.1 pool, the single-threaded kernel kept beside it as the reference and the WP-5.3.1 row-split kernel as its caller. No `src/stdlib/num/` directory exists on ai/phase-4-5 today (WP-5.3.1/5.3.2 are briefed, not implemented) — record the path you choose in the run note.
- `tests/stdlib/num/reduce.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/num/reduce.test.ts` — "parallel reduction: parity within 1e-5": the parallel dot
product and vector-matrix kernel agree with the single-threaded kernel to within 1e-5 on a fixed
fixture (small ints exact, then floats), at 1, 2 and 4 workers; the same input twice gives the
same result; an empty vector and a 1-element vector work; more workers than rows does not crash.
Fails before (no module), passes after. Metric: Kernels 1.

## 5. Diagnostics
None new. E6021 (parallel for writes the same index twice, 02-compiler/diagnostics/E6021.md) is
the existing checker code; an E8xxx code is the target-failure path from parallel-for.md. No
E-code is named for this package.

## 6. Out of scope
The row split (WP-5.3.1), chunk sizing (WP-5.3.2), the benchmark page (WP-5.3.4), the pool,
deque and thread-count flag (WP-5.2.x), the std.sync primitives (WP-5.1.x), atomics and memory
ordering (WP-5.4.x), the `par for` construct and its checker (LANG-084, E6021), SIMD, any plan document.

## 7. Open questions
- The plan page states only the scope line and the acceptance line: no API, no module, no element
  type. That is the spec we have. Recorded, not answered.
- What is "vector-matrix" here — a dot product over rows, a GEMV (matrix × vector), or both?
- Float or int, f32 or f64? A 1e-5 float tolerance is implied but a parallel sum changes the reduction order, and so the last bits. Is a fixed reduction order required (WP-5.5.x determinism), or is 1e-5 enough?
- Per-worker partials summed after the join, or one atomic accumulator (WP-5.4.1)? The E6021 rule forbids the second inside a `par for` body.
- Which pool and which worker count — WP-5.2.1's pool, WP-5.2.3's core default, WP-5.2.4's `-t`?
- Backends with "| threads | no |" (04-backends/lua.md, php.md): serial fallback, or E8xxx?
- **Size:** 2 engineer-days — likely one cycle; if the kernel and the pool wiring both land here, split kernel + wiring.
