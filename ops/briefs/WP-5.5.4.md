# Brief — WP-5.5.4: Document the guarantee

**Package:** WP-5.5.4 · area numeric · phase 5 · estimate 1 engineer-day · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.5.4.md (on ai/phase-4-5 since c244051f)
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md (branch 5.5, medium), 06-verification/determinism.md (VER-009),
06-verification/replay.md (VER-010), 00-overview/principles.md (5), 08-testing/T-049.md, docs/README.md, docs/guides/README.md, seed.

## 1. Goal
What is and is not deterministic.

Branch mission (plan page): "The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced." Seed dependencies: 5.3. Seed metric: Pages 1.

## 2. Spec quotes
- "What is and is not deterministic." — WP-5.5.4.md (Scope)
- "Page published." — WP-5.5.4.md (Acceptance); "The docs page for the changed behaviour is updated in the same pull request."
- "The same input produces byte-identical output." — 06-verification/determinism.md (Claim, VER-009); "Two builds compared by hash in CI on every commit." (Method)
- "A recorded run reproduces exactly." — 06-verification/replay.md (Claim, VER-010); "A replayed run reproduces the same tool outputs." — 08-testing/T-049.md (What it checks)
- "Deterministic by default. The same source and the same compiler version produce byte-identical output. No timestamps, no map iteration order, no random names." — 00-overview/principles.md (5)
- "Token ids match at 1 and 4 threads." — WP-5.5.1.md (Acceptance); "Same seed gives the same tokens." — WP-5.5.2.md (Acceptance)
- "The owner is the `**Owner:**` field of the page's front matter ... and its value is a link, not a bare name" — docs/guides/README.md (Owner)
- "The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced." — WP-5.5.4.md (branch 5.5 mission)

## 3. Files to touch
- `docs/guides/determinism.md` — new file: the one page — what is guaranteed (same source and compiler version → byte-identical build, principles 5; same input → byte-identical output, VER-009; same input → same tokens at any thread count, WP-5.5.1 and WP-5.5.2; a recorded run replays exactly, VER-010 and T-049) and what is not. Carries an `**Owner:**` link to `docs/setu-plan/07-engineering/workpackages/WP-5.5.4.md` (tests/docs/owner-links.test.ts requires an owner link on every page in docs/guides).
- `docs/guides/README.md` — one row in the guide table.
- `docs/README.md` — the count line that states "`docs/guides` holds 6 pages", if it is to stay true (tools/check_docs_extra.py checks the counts a page states).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.
- `docs/site/build.mjs` — expected to need no edit: the site renders docs/**/*.md by directory scan (tests/docs/site.test.ts); run `node docs/site/build.mjs` after the page lands.
No determinism page exists in docs/guides today (grepped); WP-5.5.1–5.5.3 are briefed, not implemented.

## 4. Acceptance test
`tests/docs/determinism.test.ts` — "determinism guarantee: the page is published and its links resolve": docs/guides/determinism.md exists, carries an `**Owner:**` link to docs/setu-plan/07-engineering/workpackages/WP-5.5.4.md, is listed in docs/guides/README.md, states both the guarantee (byte-identical build, VER-009; same tokens at any thread count, WP-5.5.1 and WP-5.5.2) and what is not deterministic, and `python3 tools/check_docs_extra.py` exits 0 with the page present. Fails before (no page), passes after. Metric: Pages 1.

## 5. Diagnostics
None: documentation only. No E-code is introduced; the claim page 06-verification/determinism.md states "Open until the evidence is attached to this page."

## 6. Out of scope
Fixed reduction order (WP-5.5.1), seed plumbing (WP-5.5.2), the repro test (WP-5.5.3), the memory model page (WP-5.4.4), any page inside docs/setu-plan (read-only), any code change.

## 7. Open questions
- Where does the page live — docs/guides/ beside the other hand-written guides, or another folder? No plan page names a path.
- What exactly is "not deterministic"? The plan names no list (thread interleaving, timing, unseeded random, map order?); the page must not invent guarantees — principles 5 and VER-009/010 are the only claims.
- Does "Page published" also mean the built site page (docs/*.html, committed by node docs/site/build.mjs)?
- Does the page mark the VER-009 claim's evidence status, or leave the claim page alone?
- May the page cite the WP-5.5.1–5.5.3 acceptance tests as the evidence, though they are briefed and not implemented?
- **Size:** 1 engineer-day — one cycle; a docs-only page, no code.
