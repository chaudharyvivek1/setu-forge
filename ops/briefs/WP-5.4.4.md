# Brief — WP-5.4.4: Model documentation

**Package:** WP-5.4.4 · area stdlib-sync · phase 5 · estimate 1 engineer-day · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.4.4.md (on ai/phase-4-5 since c244051f)
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md (branch 5.4, medium), 01-language/reference/atomic.md (LANG-077), 01-language/reference/shared-state.md (LANG-081), 03-stdlib/sync.md (STD-042), docs/README.md, seed.

## 1. Goal
One page stating what Setu guarantees.

Seed dependencies: 5.1. Seed metric: Pages 1.

## 2. Spec quotes
- "One page stating what Setu guarantees." — WP-5.4.4.md (Scope)
- "Page published." — WP-5.4.4.md (Acceptance); "The docs page for the changed behaviour is updated in the same pull request."
- "Atomic operations are sequentially consistent unless the memory_order argument says otherwise." — atomic.md (Rules)
- "An atomic operation is sequentially consistent unless the memory_order argument says otherwise." — atomic.md (Edge cases and pitfalls)
- "The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour." — atomic.md (Edge cases and pitfalls)
- "Every primitive documents its fairness and memory order." — 03-stdlib/sync.md (Notes)
- "One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both." — WP-5.4.4.md (branch mission)
- "its value is a link, not a bare name" — docs/guides/README.md (Owner)

## 3. Files to touch
- `docs/guides/memory-model.md` — new file: the one page (default sequentially consistent, the memory_order argument and its orderings of WP-5.4.2, the per-target guarantee, the E8xxx rule). It carries an `**Owner:**` front-matter line linking to the WP-5.4.4 plan page (tests/docs/owner-links.test.ts enforces this on every page in docs/guides).
- `docs/guides/README.md` — one row in the guide table.
- `docs/README.md` — the "`docs/guides` holds 6 pages" count line, if the page count it states is to stay true (tools/check_docs_extra.py checks the counts pages state).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.
- `docs/site/build.mjs` — expected to need no edit: the site renders docs/**/*.md by directory scan (tests/docs/site.test.ts); run `node docs/site/build.mjs` after the page lands.

## 4. Acceptance test
`tests/docs/memory-model.test.ts` — "memory model: the page is published and its links resolve": docs/guides/memory-model.md exists, carries an `**Owner:**` link to docs/setu-plan/07-engineering/workpackages/WP-5.4.4.md, is listed in docs/guides/README.md, states the default (sequentially consistent), the memory_order argument and the E8xxx rule (atomic.md), and `python3 tools/check_docs_extra.py` exits 0 with the page present. Fails before (no page), passes after. Metric: Pages 1.

## 5. Diagnostics
None: documentation only. E6014, E6015 and E6006 (02-compiler/diagnostics/) are the existing concurrency codes the page may cite; this package introduces none.

## 6. Out of scope
The atomic type (WP-5.4.1), ordering annotations (WP-5.4.2), backend emit (WP-5.4.3), the determinism page (WP-5.5.4), any page inside docs/setu-plan (read-only), any code change.

## 7. Open questions
- Where does the page live — docs/guides/ beside the other hand-written guides, or another folder? No plan page names a path; docs/guides is "the how-to pages that are not part of the plan document set".
- Does the page state only what the plan guarantees (atomic.md, sync.md), or also what the implementation does today? WP-5.4.1–5.4.3 may not be implemented yet when this lands.
- Should the page name the orderings? WP-5.4.2's seed metric "Orderings 3" is the only count; the plan names no orderings.
- Does "Page published" also mean the built site page (docs/*.html, committed by node docs/site/build.mjs)?
- **Size:** 1 engineer-day; one cycle.
