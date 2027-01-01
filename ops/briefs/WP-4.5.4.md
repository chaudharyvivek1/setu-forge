# Brief — WP-4.5.4: Copy-count test

**Package:** WP-4.5.4 · area typecheck · phase 4 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.5.4.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/02-compiler/passes/borrow-checker.md,
docs/setu-plan/03-stdlib/io.md, docs/setu-plan/03-stdlib/memory.md, and the seed below.

## 1. Goal
Assert zero copies in the forward pass.

Branch mission (seed): "Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code."
Seed dependencies: 4.1, 4.4. Seed metric: Tests 1.

## 2. Spec quotes
- "Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code." — branch 4.5 mission (seed; ops/ROADMAP-PHASE-4-5.md branch 4.5, risk high)
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "Reader, Writer, BufferedReader, copy" — io.md (Key API) — `copy` is the operation this test must see zero of
- "Buffered reader is O(1) per read; copy is O(n)." — io.md (Cost and effects)
- "The pass never accepts a program it should reject; a false acceptance is a soundness bug and has priority over any other work." — docs/setu-plan/02-compiler/passes/borrow-checker.md (Invariants)
- "Typed memory stores with retrieval helpers." — docs/setu-plan/03-stdlib/memory.md (Purpose)
- "Assert zero copies in the forward pass." / "Test passes on the 10M model." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/` or `src/stdlib/memory/` — a copy counter the test can read (e.g. a counter
  incremented by any buffer `copy`/`slice` that allocates), if none exists; reuse the mapping
  (WP-4.4.1), the tensor view (WP-4.4.4) and the view (WP-4.5.1) rather than adding a new one.
- `tests/stdlib/memory/copy-count.test.ts` — new file (the acceptance test).
- `tests/fixtures/` — a small model fixture if the 10M model is not checked in (see open questions).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
No forward pass, GGUF fixture or model file exists in `src/` or `tests/` at the time of writing —
report that rather than inventing a model.

## 4. Acceptance test
`tests/stdlib/memory/copy-count.test.ts` — "copy-count: zero copies in the forward pass": run the
forward pass over a mapped model's tensors through views; the copy counter stays 0 and the
resulting logits match the reference run. Fails before (no counter / copies present), passes
after. Metric: Tests 1.

## 5. Diagnostics
None new: this is a test, not a pass. A non-zero count fails the test with the count and the
call site; no E-code is introduced (the 320-code catalogue, docs/setu-plan/02-compiler/
diagnostics/INDEX.md, has no copy code).

## 6. Out of scope
The view type (WP-4.5.1), the borrow rule (WP-4.5.2), the kernel view rule (WP-4.5.3), the mmap
shim (WP-4.4.1), the GGUF header and tensor table (WP-4.4.2, WP-4.4.3), the tensor view
(WP-4.4.4), a performance benchmark of the forward pass, any plan document.

## 7. Open questions
- No plan page exists for this package and no page under docs/setu-plan mentions a forward pass, a 10M model or a copy count: the spec is the roadmap table plus the seed lines. Recorded, not answered.
- What is "the 10M model" — a fixture of 10M parameters? No model file or GGUF fixture is in the repo.
- Where is the forward pass it measures? No matmul/kernel exists in `src/` yet (WP-4.5.3 is the kernel-view package).
- What counts as a copy — any allocation, any `copy` call (io.md Key API), or a byte count above zero? Who instruments it?
- Must the test run in the normal suite (fast) or as a slow/benchmark test? The 10M model may not fit one cycle's time.
- Is the metric "Tests 1" a single test file or a single test case?
- **Size:** 2 engineer-days, high risk — depends on WP-4.5.3 and the GGUF reader; likely one cycle only after those land.
