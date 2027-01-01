# Brief — WP-4.5.3: Pass to a kernel

**Package:** WP-4.5.3 · area typecheck · phase 4 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.5.3.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/02-compiler/passes/type-checker.md and
borrow-checker.md, docs/setu-plan/01-language/reference/primitive-types.md, and the seed below.

## 1. Goal
Kernels accept views as well as owned buffers.

Branch mission (seed): "Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code."
Seed dependencies: 4.1, 4.4. Seed metric: Kernels 3.

## 2. Spec quotes
- "Infers local types, checks calls, and builds the typed high-level IR." — docs/setu-plan/02-compiler/passes/type-checker.md (What it does)
- "Type mismatch", "missing field", "argument count mismatch" — type-checker.md (Checks and failures)
- "The pass never accepts a program it should reject; a false acceptance is a soundness bug and has priority over any other work." — type-checker.md (Invariants)
- "Checks that references do not outlive their owners and that mutation is exclusive." — docs/setu-plan/02-compiler/passes/borrow-checker.md (What it does)
- "Ownership without named lifetimes: the rules and the cases they reject." — docs/setu-plan/10-research/borrow-checking-light.md (RES-007)
- "The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit." — docs/setu-plan/01-language/reference/primitive-types.md (Meaning)
- "Kernels accept views as well as owned buffers." / "matmul runs on a view." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/memory/view.ts` — read (the view from WP-4.5.1); the kernel reads it as its buffer.
- `src/typecheck/check.ts` (or `src/typecheck/infer.ts`) — edit: where a call expects an owned
  buffer, accept a `buffer_view[T]` whose element type `T` matches; a wrong `T` is the existing
  type-mismatch diagnostic. Note `src/typecheck/view.ts` is the typed view of WP-011 (node span →
  type), not a buffer view — do not confuse the two.
- `tests/stdlib/memory/kernel-view.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
No matmul/gemm kernel exists in `src/` or `tests/` at the time of writing — report that rather
than inventing a kernel library in this package.

## 4. Acceptance test
`tests/stdlib/memory/kernel-view.test.ts` — "matmul runs on a view": a small matmul kernel (or
the nearest existing kernel helper) called with a view over a mapping/arena buffer gives the same
result as the same call with an owned buffer; the view is not copied into a new buffer. Fails
before (a view is not accepted where a buffer is expected), passes after. Metric: Kernels 3.

## 5. Diagnostics
None new. A view where a buffer of another element type is expected uses the type checker's
existing mismatch code (type-checker.md, Checks and failures); the lifetime rule is E6001
(docs/setu-plan/02-compiler/diagnostics/E6001.md), owned by WP-4.5.2, not redefined here.

## 6. Out of scope
The `buffer_view[T]` type itself (WP-4.5.1), the borrow rule (WP-4.5.2), the copy-count test
(WP-4.5.4), the arena (WP-4.1.2), the mapping (WP-4.4.1), the tensor view (WP-4.4.4), any new
kernel math, the thread pool (5.2) and parallel matmul (5.3), any plan document.

## 7. Open questions
- No plan page exists for this package and no page under docs/setu-plan mentions kernels, matmul or weights: the spec is the roadmap table plus the seed lines. Recorded, not answered.
- Which kernels are "Kernels 3"? No kernel exists in the repo yet — is this package meant to add the first ones, or does it wait for a kernel package?
- Is "pass to a kernel" a type-checker rule (accept `buffer_view[T]` for a buffer parameter), a lowering step, or both? The area is `typecheck`.
- Does a kernel take the view by value, by borrow, or as `buffer_view[T]` with a declared element type?
- Does the no-copy promise need a test here, or is it the copy-count test of WP-4.5.4?
- Does the `T` of the view have to match the buffer's element type, and which types are allowed (the primitive set is closed)?
- **Size:** 2 engineer-days, high risk — one cycle once WP-4.5.1 lands; split (a) type rule,
  (b) the matmul-on-a-view test if it grows.
