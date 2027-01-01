# Brief — WP-5.3.1: Row split

**Package:** WP-5.3.1 · area numeric · phase 5 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.3.1.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, 01-language/reference/parallel-for.md, 03-stdlib/sync.md,
04-backends/*.md, and the seed below.

## 1. Goal
Divide rows across workers.

Branch mission (seed): "Split the output rows of matmul across the pool, with the same numeric
result as the single-threaded kernel."
Seed dependencies: 3.2, 5.2. Seed metric: Cases 4. Seed acceptance: "Same output as single-thread."

## 2. Spec quotes
- "par for runs the iterations in parallel and waits for all of them to finish." — parallel-for.md
  (LANG-084); "The body may only write to distinct indices; a shared write is rejected by the
  checker." ("rejected (E6021)"): one worker owns each output row
- "Python: a thread pool map; JS: Promise.all on chunks; Java: parallelStream; Go: errgroup." — parallel-for.md (Lowering)
- "The rule holds for every target: a target that cannot express it fails with an E8xxx code,
  never by changing behaviour." — parallel-for.md (Edge cases and pitfalls)
- "| Effects | none |", "| Error type | LockError |", "Every function that can fail returns
  Result, never a panic." — 03-stdlib/sync.md (At a glance, Acceptance checks)
- "| threads | worker threads |" — 04-backends/js.md, ts.md; "no" — lua.md, php.md
- "Divide rows across workers." / "Same output as single-thread." — the seed (goal, acceptance)
- No page under docs/setu-plan names a matmul or numeric kernel (grepped) — the seed is the only statement of it.

## 3. Files to touch
- `src/stdlib/num/matmul.ts` — new file: the row-split matmul (output rows split across the
  WP-5.2.1 pool, the single-threaded kernel kept beside it as the reference). No `src/stdlib/num/`
  directory exists on ai/phase-4-5 today — record the path you choose in the run note; WP-5.2.1 is briefed, not implemented.
- `tests/stdlib/num/matmul.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/num/matmul.test.ts` — "row split: same output as single-thread": a fixed matmul
(small ints, then floats) computed by the parallel row-split kernel matches the single-threaded
kernel and a hand-computed reference element for element; every output row is written exactly
once across workers (the E6021 rule); a 1-row matrix still works; the result is identical run
to run. Fails before (no module), passes after. Metric: Cases 4.

## 5. Diagnostics
None new. E6021 (shared write) is the checker's code; E8xxx is the target-failure code from parallel-for.md. No new E-code.

## 6. Out of scope
Chunk sizing (WP-5.3.2), the parallel reduction / vector-matrix kernel (WP-5.3.3), the benchmark
page (WP-5.3.4), the pool, deque and thread-count flag (WP-5.2.x), the `par for` construct and
its checker (LANG-084, E6021), SIMD, any plan document.

## 7. Open questions
- No plan page exists for this package; "Divide rows across workers" plus "Same output as single-thread" is the spec we have. Not answered.
- Which module owns the kernel — std.num (num.md Key API is "Int, Float, Decimal, parse_int,
  parse_float", no matmul), a new std.matmul, or an internal benchmark kernel?
- Element type and shape: f32, f64 or a generic numeric trait? Row-major? A new buffer or a
  caller-supplied one (branch 4.5 buffer views)?
- "Same output as single-thread" — bit-identical, or within a tolerance? WP-5.3.3 says 1e-5.
- Worker count: the WP-5.2.1 pool, the WP-5.2.3 default, or the WP-5.2.4 `-t` flag?
- Backends with "| threads | no |" (lua.md, php.md): run serially, or fail with E8xxx?
- **Size:** 2 engineer-days — likely one cycle; if element type and ownership both land here, split into kernel + row-split.
