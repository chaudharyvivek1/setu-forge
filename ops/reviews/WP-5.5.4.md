# WP-5.5.4 review

- **Package:** WP-5.5.4 — Document the guarantee (numeric, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 8e102e87. The verify record (`ops/verifies/WP-5.5.4.md`) cites
  implementing commit 55ba25f0 over base 3191d074; both hashes are gone after the round-049
  history rewrite — the files are carried by c1efea68 (`feat(stdlib-sync): Backend emit`, message
  `WP: WP-5.4.3`), which bundles WP-5.4.1–5.4.4 and WP-5.5.1–5.5.4 in one commit. `git diff
  main...ai/phase-4-5` is only `ops/runs/round-049/integrate.md` (main is at 943df233, an ancestor
  of head), so the package diff was read with `git show c1efea68 -- <paths>` and the files at head.
  Package files: `docs/guides/determinism.md` (new, 92 lines, GUIDE-005),
  `tests/docs/determinism.test.ts` (new, 131 lines), `docs/guides/README.md:19` (one row),
  `docs/README.md:64` (guides count 6 -> 12), `CHANGELOG.md:7` (one line), the rebuilt site
  (`docs/guides-determinism.html`, `docs/guides.html`, `docs/site/search.json`,
  `docs/sitemap.xml`), and `tests/docs/owner-links.test.ts:66-67` (the owner-link regex widened).
  No prior review.
- **Reviewed:** 2027-01-02, round 049, review lane — reviewer sub-agent pass + lane re-check at
  head. Medium risk — one reviewer pass (not one of the high-risk 4.4 / 4.5 / 5.1 / 5.2 / 5.3
  packages).

## Verdict

**SHIP** — 0 blockers, 4 nits.

## Findings (nits only)

- [nit] `docs/guides/determinism.md:19-20` — "the `determinism (build twice, compare)` step builds
  `dist` twice and compares the SHA-256 of the file list". The step (`tools/verify.sh:117-121`)
  hashes the existing `dist`, rebuilds it once (`rm -rf dist && npm run build`), hashes again and
  compares — it does not build twice. Say "hashes `dist`, rebuilds it, hashes again".
- [nit] `tests/docs/owner-links.test.ts:66-67` — the shared owner-link pattern is widened to
  `WP-[\d.]+`, which also accepts a malformed id (`WP-5..4`, `WP-5.4.4.1`). `WP-\d+(?:\.\d+)*`
  allows the dotted phase 4-5 ids and nothing else. The file is not in brief §3's files-to-touch
  list; the change is the enabling fix for a dotted owner link (needed by WP-5.4.4 too) and the
  owner-link test still passes 3/3, so it is a nit, not a scope blocker.
- [nit] `docs/guides/determinism.md:69-73` — the bullet says "the plan names no list" and then
  gives "for example, the wall clock"; the plan does name "no timestamps" (principles 5), so cite
  that rather than inventing the example.
- [nit] `docs/guides/determinism.md:41-45` — the WP-5.5.3 bullet says the repro test's golden list
  is kept as the regression case; the golden pin does not catch a reduction-order change (see the
  WP-5.5.3 review, nit at `tests/stdlib/num/repro.test.ts:28-30`) — it pins the PRNG and the
  sampling step. The page's wording is fair; recorded so the two pages agree.

## What the page says (read at head, not inferred)

`docs/guides/determinism.md` (92 lines): title "Determinism and replay", front matter line 3
carries `**Doc ID:** GUIDE-005` and `**Owner:** [WP-5.5.4](../setu-plan/07-engineering/
workpackages/WP-5.5.4.md)` — the owner-link convention of `docs/guides/README.md`, with the link
resolving to the plan page. GUIDE-005 is unique among the guides (GUIDE-000..005, one each).

- "What is guaranteed" (:10-53): deterministic by default (principles 5, quoted verbatim), the
  `determinism (build twice, compare)` gate step; VER-009 byte-identical output with the method
  "two builds compared by hash in CI on every commit"; the same tokens at any thread count —
  WP-5.5.1 (`REDUCTION_BLOCK` 64, fixed blocks, pairwise tree, `dotParallel` = `dotFixed`) and
  WP-5.5.2 (xoshiro128** from splitmix32, `sampleToken`, worker stream from seed and index only);
  WP-5.5.3's repro test; VER-010 / T-049 replay. It states the claim pages still carry their plan
  status "Open until the evidence is attached to this page" and that the guide does not change
  the plan — checked against `docs/setu-plan/06-verification/determinism.md` and `replay.md`,
  both still say exactly that.
- "What is not guaranteed" (:55-73): only the same source and compiler version; randomness is
  deterministic only when seeded (LANG-093, STD-040 — the three quotes are verbatim in
  `random-effect.md:23,27,37`); nothing beyond the claim is promised.
- "The evidence today" table (:75-82) and "Related" (:84-92).

`tests/docs/determinism.test.ts` — "determinism guarantee: the page is published and its links
resolve": page exists and is non-empty; the `**Owner:**` line links to the WP-5.5.4 plan page
(:79-86); `docs/guides/README.md` links to it (:92-95); the guarantee is stated (byte-identical,
VER-009, thread count, WP-5.5.1, WP-5.5.2, VER-010, a "What is not guaranteed" section, "seeded")
(:99-111); every internal link resolves (:115-118); `python3 tools/check_docs_extra.py` exits 0
(:122-130). Nothing asserted is weaker than the brief's acceptance.

## Scope check

In brief: `docs/guides/determinism.md` (new), `docs/guides/README.md` (one row), `docs/README.md`
(count 6 -> 12), `CHANGELOG.md:7` (one line), `tests/docs/determinism.test.ts` (new), the site
rebuilt by `node docs/site/build.mjs` (no `docs/site/build.mjs` edit), plus the one enabling line
in `tests/docs/owner-links.test.ts`. `docs/setu-plan/**` untouched (only the generated
`docs/setu-plan*.html` site pages changed). No source file, no new dependency, no TODO, no
commented-out code, no new diagnostic code. Out of scope and untouched: WP-5.5.1, WP-5.5.2,
WP-5.5.3, the memory model page (WP-5.4.4), any code change.

## Verifier block (quoted)

```
WP-5.5.4 verify
  gate: bash tools/verify.sh -> exit 0 (23 ok checks, VERIFY PASSED, no GATE FAILED line)
  before: node --test dist/tests/docs/determinism.test.js at 3191d074 (55ba25f0^, worktree,
          head test copied in) -> fail (as expected): exit 1, `# tests 1 / # pass 0 / # fail 1`,
          first failure `not ok 1 - determinism guarantee: the page is published and its links
          resolve`, AssertionError: "the guide is missing:
          /scratch/work/before-554/docs/guides/determinism.md"
  after:  node --test dist/tests/docs/determinism.test.js at 8937ec80 -> exit 0,
          `# tests 1 / # pass 1 / # fail 0 / # skipped 0`
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); the brief names no CLI command
  failed checks: none
```

(`ops/verifies/WP-5.5.4.md`, round 049 verify; gate exit 0, 23 of 23 executed checks ok, 2612
tests / 2602 pass / 0 fail / 10 skipped, determinism byte-identical rebuild
`2cb74952…ec28`.)

## Lane run

At head 8e102e87: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/docs/determinism.test.js` -> `# tests 1 / # pass 1 / # fail 0`; `node --test
dist/tests/docs/owner-links.test.js` -> `# tests 3 / # pass 3 / # fail 0`; `node --test
dist/tests/docs/site.test.js` -> 1/1; `python3 tools/check_docs_extra.py` exit 0 (docs/guides 13
pages, 275 links, 0 broken; 79 count claims checked, 0 wrong); `node docs/site/build.mjs` exit 0
with no drift in the package's pages (only `docs/updates.html`, the git-log page, changes on
every commit). `docs/guides-determinism.html` is present and `guides-determinism.html` is in
`sitemap.xml` and `docs/site/search.json`. The reviewer sub-agent read the diff, brief, page and
test and returned **SHIP**, 0 blockers, 3 nits; the lane re-check added the owner-link regex nit.

## Note (not a finding on this diff)

The round-049 history rewrite dropped the verify hashes (3191d074, 55ba25f0, 8937ec80, 86be4c01)
from the repository, and c1efea68 carries eight work packages under a `WP: WP-5.4.3` message.
The package content is intact at head; recorded so the stale hashes in the ledger note and the
verify record are explained. The stray `tools/__pycache__/ledger.cpython-312.pyc` the verify
record notes is still in the tree (1 tracked path) — it does not fail the gate.
