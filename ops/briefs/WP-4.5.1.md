# Brief — WP-4.5.1: View type

**Package:** WP-4.5.1 · area typecheck · phase 4 · estimate 3 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.5.1.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/02-compiler/passes/borrow-checker.md,
docs/setu-plan/10-research/borrow-checking-light.md, docs/setu-plan/03-stdlib/memory.md,
docs/setu-plan/01-language/reference/primitive-types.md, and the seeded brief text kept below.

## 1. Goal
buffer_view[T] with offset and length.

Branch mission (seed): "Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code."
Seed dependencies: 4.1, 4.4. Seed metric: Types 1.

## 2. Spec quotes
- "Checks that references do not outlive their owners and that mutation is exclusive." — docs/setu-plan/02-compiler/passes/borrow-checker.md (What it does)
- "Use after move", "double move", "conflicting borrow" — borrow-checker.md (Checks and failures)
- "Ownership without named lifetimes: the rules and the cases they reject." — docs/setu-plan/10-research/borrow-checking-light.md (RES-007, At a glance)
- "The pass never accepts a program it should reject; a false acceptance is a soundness bug and has priority over any other work." — borrow-checker.md (Invariants)
- "Typed memory stores with retrieval helpers." — docs/setu-plan/03-stdlib/memory.md (Purpose)
- "The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit." — docs/setu-plan/01-language/reference/primitive-types.md (Meaning)
- "buffer_view[T] with offset and length." / "A view reads the parent's bytes." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/memory/view.ts` — new file: `bufferView(parent, offset, length)` returning a
  read-only view over a `Uint8Array` (the arena buffer of `src/stdlib/memory/arena.ts`, or a
  mapping) that carries its offset and length and reads the parent's bytes.
- `src/types/types.ts` — edit only if the view must be a `Type` kind (`kind: "view"`); the plan
  fixes no type kind — see open questions.
- `tests/stdlib/memory/view.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/memory/view.test.ts` — "buffer_view: a view reads the parent's bytes": a parent
buffer of known bytes; a view at offset 4 of length 8 reads exactly the parent's bytes 4..12;
the view's offset and length are the ones asked for; the view is read-only (no write path); an
offset or length past the parent's end is refused, not silently clamped. Fails before (no
module), passes after. Metric: Types 1.

## 5. Diagnostics
None new: the borrow checker already owns E6001..E6005 (docs/setu-plan/02-compiler/diagnostics/
E6001.md .. E6005.md). The rule that a view cannot outlive its owner is WP-4.5.2, not here.

## 6. Out of scope
The lifetime rule that a view cannot outlive its owner (WP-4.5.2), the escape cases (WP-4.5.3),
the rest of branch 4.5, the arena itself (WP-4.1.2), the mapping (WP-4.4.1), the tensor view
(WP-4.4.4), any numeric kernel, any plan document.

## 7. Open questions
- No plan page exists for this package and no page under docs/setu-plan mentions buffer_view: the spec is the roadmap table plus the seed lines. Recorded, not answered.
- Is `buffer_view[T]` a language type in the type checker (`src/types/types.ts`), or a stdlib object with a JS/TS shape? No plan page gives it a syntax or a kind.
- Where does the element type `T` come from — `int`, `float`, or a fixed set? The primitive set is closed and names no view.
- Does a view carry an owner reference so the borrow checker can see it (WP-4.5.2), or is that added there?
- Is the view read-only, or is there a mutable variant? The branch mission says "no unsafe code".
- **Size:** 3 engineer-days, high risk — likely more than one cycle. Proposed split: (a) the
  view type with offset, length and the read test, (b) typing it in the checker. Orchestrator decides.
