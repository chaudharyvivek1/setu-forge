# implement — round 046

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.5.3 (Repro
test) and WP-5.5.4 (Document the guarantee), both risk medium (branch 5.5, per the ledger note) —
not the high-risk tier (4.4, 4.5, 5.1, 5.2, 5.3) — so both fit this run. Both commits are on
`ai/phase-4-5`, rebased onto `origin/ai/phase-4-5` (`48244fac`, the round 046 verify ledger
commit) before the push; the ledger conflict was resolved to the remote copy and the two statuses
re-applied with `tools/ledger.py`.

## WP-5.5.3 — Repro test

- status: `briefed` -> `in-progress` -> `implemented` (cycle 46)
- commit: `3191d074` on `ai/phase-4-5` — `test(numeric): the repro test — the same input
  produces the same token ids twice` + `WP: WP-5.5.3`
- files:
  - `tests/stdlib/num/repro.test.ts` (new, 2 tests) — the whole deliverable; no `src/` change.
    The fixture model is the one WP-5.5.1's acceptance test uses: a fixed input vector (N=256),
    VOCAB=8 fixed weight rows, one `dotParallel` per row for the logits (scaled by
    `LOGIT_SCALE` 0.05 so the softmax is not saturated), then `STEPS=4` token ids drawn with
    `sampleToken` over `Rand.fromSeed(42)`.
  - `CHANGELOG.md` — one line.
- test: `tests/stdlib/num/repro.test.ts` — "repro: the same input produces the same token ids
  twice" (two runs at 1 thread equal; two runs at 4 threads equal; 1-thread equals 4-thread
  (WP-5.5.1); a different seed gives a different list) and "repro: the golden token-id list is
  kept as the regression case" (golden `[1, 6, 0, 1]`, T-049).
- failing-first evidence: no repro test existed before (the file is the deliverable); with the
  golden perturbed to `[9, 9, 9, 9]` the golden test fails (`# pass 1, # fail 1`), and with the
  golden restored both pass (`# pass 2, # fail 0`).
- open questions answered: the "model" is the WP-5.5.1/5.5.2 fixture path (no model runner in
  `src/`); "twice" is both two runs at the same thread count and 1 vs 4 threads; the expected
  ids are a checked-in golden list plus the two runs compared with each other; the fixture is
  small (N=256) so the test runs in ~0.4 s; the file lives in `tests/stdlib/num/` as the brief
  names it.

## WP-5.5.4 — Document the guarantee

- status: `briefed` -> `in-progress` -> `implemented` (cycle 46)
- commit: `55ba25f0` on `ai/phase-4-5` — `docs(determinism): the determinism and replay
  guarantee page` + `WP: WP-5.5.4`
- files:
  - `docs/guides/determinism.md` (new) — GUIDE-005, `**Owner:**` link to
    `docs/setu-plan/07-engineering/workpackages/WP-5.5.4.md`: what is guaranteed (principles 5
    and VER-009 byte-identical build, checked by `tools/verify.sh`; same tokens at any thread
    count, WP-5.5.1 and WP-5.5.2; the repro test, WP-5.5.3; replay, VER-010 and T-049) and a
    "What is not guaranteed" section (same compiler version only; randomness deterministic only
    when seeded, LANG-093; nothing outside the claim is promised).
  - `docs/guides/README.md` — one row in the guide table.
  - `docs/README.md` — `docs/guides` holds 12 pages (was 11).
  - `CHANGELOG.md` — one line.
  - `docs/*.html`, `docs/site/search.json`, `docs/sitemap.xml` — rebuilt by
    `node docs/site/build.mjs` (`docs/guides-determinism.html` new); `docs/site/build.mjs` needed
    no edit.
  - `tests/docs/determinism.test.ts` (new, 1 test) — the acceptance test.
- test: `tests/docs/determinism.test.ts` — "determinism guarantee: the page is published and
  its links resolve".
- failing-first evidence: with `docs/guides/determinism.md` moved away, the test fails
  (`# pass 0, # fail 1`); with the page present it passes (`# pass 1, # fail 0`).
- open questions answered: the page lives in `docs/guides/` (beside memory-model.md); "not
  deterministic" is stated as what the plan names only (same compiler version, unseeded
  randomness, nothing outside the claim) — no invented list; "Page published" includes the
  rebuilt site page `docs/guides-determinism.html`; the VER-009/VER-010 claim pages are left
  alone (their "Open until the evidence is attached" status is noted, not edited — the plan is
  read-only); the WP-5.5.1–5.5.3 tests are cited as evidence and all three are implemented.

## Gate

- `bash tools/verify.sh` on `ai/phase-4-5` after the ledger commit: exit 0, **VERIFY PASSED**
  (`node --test` 2612 tests, 2602 pass, 0 fail, 10 skipped; byte-identical rebuild).

## Round 048 implement re-run — status restored (no new code)

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.5.3 and
WP-5.5.4 again: the round 046 verify commit `f9822af2` was written on a pre-implement copy of the
ledger and dropped both `implemented` statuses back to `briefed` (flagged in the round 047 report).
The deliverables are still on `ai/phase-4-5` — `3191d074` (tests/stdlib/num/repro.test.ts) and
`55ba25f0` (docs/guides/determinism.md, guides index, docs/README count 12, rebuilt site,
tests/docs/determinism.test.ts) — so nothing new was built and no source file changed.

- WP-5.5.3: `briefed` -> `in-progress` -> `implemented` (cycle 46, commit `3191d074`).
  `node --test dist/tests/stdlib/num/repro.test.js` — 2 tests, 2 pass, 0 fail.
- WP-5.5.4: `briefed` -> `in-progress` -> `implemented` (cycle 46, commit `55ba25f0`).
  `node --test dist/tests/docs/determinism.test.js` — 1 test, 1 pass, 0 fail.
- Gate: `bash tools/verify.sh` on `ai/phase-4-5` — exit 0, VERIFY PASSED (byte-identical rebuild).
