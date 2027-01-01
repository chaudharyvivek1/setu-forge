# Brief — WP-4.5.2: Borrow rules

**Package:** WP-4.5.2 · area typecheck · phase 4 · estimate 3 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.5.2.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/02-compiler/passes/borrow-checker.md,
docs/setu-plan/02-compiler/diagnostics/E6001.md, docs/setu-plan/08-testing/T-012.md,
docs/setu-plan/10-research/borrow-checking-light.md, and the seeded brief text kept below.

## 1. Goal
A view cannot outlive its owner; checked.

Branch mission (seed): "Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code."
Seed dependencies: 4.1, 4.4. Seed metric: Cases 4.

## 2. Spec quotes
- "Checks that references do not outlive their owners and that mutation is exclusive." — docs/setu-plan/02-compiler/passes/borrow-checker.md (What it does)
- "Use after move", "double move", "conflicting borrow" — borrow-checker.md (Checks and failures)
- "A reference is used after the value it points to is dropped." — docs/setu-plan/02-compiler/diagnostics/E6001.md (Meaning); "Copy the value or shorten the borrow." — E6001.md (Fix)
- "Move, double move, borrow outlives owner." — docs/setu-plan/08-testing/T-012.md (What it checks)
- "Ownership without named lifetimes: the rules and the cases they reject." — docs/setu-plan/10-research/borrow-checking-light.md (RES-007)
- "The pass never accepts a program it should reject; a false acceptance is a soundness bug and has priority over any other work." — borrow-checker.md (Invariants)
- "A view cannot outlive its owner; checked." / "An escaping view reports." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/ownership/check.ts` — edit (PASS-012, the existing borrow checker): treat a `buffer_view`
  from WP-4.5.1 as a borrow of its parent and report a view that outlives its owner with E6001
  (the code and wording already in the pass).
- `tests/ownership/view-borrow.test.ts` — new file (the acceptance test): four view-borrow cases
  (the seed metric's "Cases 4"), each a small Setu source plus its expected E6001 or clean result.
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Depends on the view type (WP-4.5.1) — report if absent rather than inventing a second view.

## 4. Acceptance test
`tests/ownership/view-borrow.test.ts` — "borrow rules: an escaping view reports": four cases
over a view of an arena/mapping owner — (1) a view read inside its owner's block is accepted,
(2) a view returned from the function that owns the parent reports E6001, (3) a view bound
outside the owner's block reports E6001, (4) a view used after the owner is dropped reports
E6001. Fails before (no rule), passes after. Metric: Cases 4.

## 5. Diagnostics
E6001 — "Borrow outlives its owner", docs/setu-plan/02-compiler/diagnostics/E6001.md (owner of
this rule). E6002 (mutation while borrowed) and E6003–E6005 already exist in the pass and are
not redefined here; no new code is introduced.

## 6. Out of scope
The `buffer_view[T]` type itself (WP-4.5.1), the escape cases of the later packages (WP-4.5.3,
WP-4.5.4), the arena (WP-4.1.2), the mapping (WP-4.4.1), the tensor view (WP-4.4.4), the
concurrency checks (phase 5), any new diagnostic code, any plan document.

## 7. Open questions
- No plan page exists for this package and no page under docs/setu-plan mentions buffer_view: the spec is the roadmap table plus the seed lines. Recorded, not answered.
- Which four cases are "Cases 4"? The seed names none; the four in the acceptance test are a proposal, not a quote.
- What surface syntax does a Setu program use to make a view? `src/ownership/check.ts` already records that grammar v0.1 has no `&`/`&mut`; a view constructor call is not in the grammar either.
- How does the checker know a call returns a view of its argument — a declared signature, a builtin name, or a type annotation?
- Is a view of a *parameter* allowed to escape (as the existing pass allows for a borrow of a parameter)?
- Does the E6001 message need a view-specific cause/fix, or the existing one?
- **Size:** 3 engineer-days, high risk — likely more than one cycle. Proposed split: (a) the
  rule for a local owner + two cases, (b) the remaining cases. Orchestrator decides.
