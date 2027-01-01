# Research — round 017

- WP-5.5.4 — picked pending; brief `ops/briefs/WP-5.5.4.md`; acceptance test `tests/docs/determinism.test.ts` — "determinism guarantee: the page is published and its links resolve" (docs/guides/determinism.md exists with an owner link to WP-5.5.4, is listed in docs/guides/README.md, states the guarantee — byte-identical build VER-009, same tokens at any thread count WP-5.5.1/5.5.2 — and what is not deterministic; `python3 tools/check_docs_extra.py` exits 0).

Only WP-5.5.4 was pending on ai/phase-4-5 (23 briefed, 16 verified). Its seeded brief was
tightened, not rewritten: verified against ops/ROADMAP-PHASE-4-5.md (branch 5.5 determinism, risk
medium), docs/setu-plan/07-engineering/workpackages/WP-5.5.4.md,
docs/setu-plan/06-verification/determinism.md (VER-009) and replay.md (VER-010),
docs/setu-plan/00-overview/principles.md (5), docs/setu-plan/08-testing/T-049.md,
docs/README.md, docs/guides/README.md, and the branch tree: no determinism page in docs/guides,
tests/docs/owner-links.test.ts and tools/check_docs_extra.py exist (grepped). Brief is 47 lines.
No code here; no plan document edited. Round note: `python3 tools/cycle.py round` on the branch
prints 13 (branch state.json lags main, which is at round 17); filed as round-017 to match main.
