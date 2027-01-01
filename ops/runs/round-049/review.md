# review — round 049

Lane: review (`ops/lanes/review.md`). Branch: `ai/phase-4-5` @ 8e102e87. Two verified packages,
each a single reviewer pass (medium risk — not one of the high-risk 4.4 / 4.5 / 5.1 / 5.2 / 5.3
packages).

- **WP-5.5.3** — SHIP — 0 blockers (4 nits) → `reviewed`
- **WP-5.5.4** — SHIP — 0 blockers (4 nits) → `reviewed`

Records: `ops/reviews/WP-5.5.3.md`, `ops/reviews/WP-5.5.4.md`.

## Diff read

`git diff main...ai/phase-4-5` is only `ops/runs/round-049/integrate.md` — main is at 943df233,
an ancestor of head — so the package diffs were read with `git show c1efea68 -- <paths>` plus
the files at head. The verify records cite 3191d074 (WP-5.5.3) and 55ba25f0 (WP-5.5.4); those
hashes no longer exist after the round-049 history rewrite. c1efea68 (`feat(stdlib-sync): Backend
emit`, `WP: WP-5.4.3`) carries WP-5.4.1–5.4.4 and WP-5.5.1–5.5.4 in one commit; the content of
both packages is intact at head.

## Lane run

At head 8e102e87: `npm install`; `npx tsc -p tsconfig.json` exit 0;
`node --test dist/tests/stdlib/num/repro.test.js` -> 2 pass / 0 fail (5 runs);
`node --test dist/tests/docs/determinism.test.js` -> 1 pass / 0 fail;
`node --test dist/tests/docs/owner-links.test.js` -> 3 pass / 0 fail;
`node --test dist/tests/docs/site.test.js` -> 1 pass / 0 fail;
`python3 tools/check_docs_extra.py` exit 0 (13 guides, 275 links, 0 broken; 79 counts, 0 wrong);
`node docs/site/build.mjs` exit 0, no drift in the package pages.

## Nits (not blocking)

- WP-5.5.3 `tests/stdlib/num/repro.test.ts:28-30` — the header says a reduction-order change fails
  at the golden; a left fold and a reverse left fold both still draw `[1, 6, 0, 1]` (logits differ
  bitwise in 7 of 8 rows), so the golden pins the PRNG and the sampling step only.
- WP-5.5.3 `tests/stdlib/num/repro.test.ts:57` — `Math.sin` / `Math.cos` fixture is not
  engine-independent; the golden could drift on another engine.
- WP-5.5.4 `docs/guides/determinism.md:19-20` — the gate step hashes `dist`, rebuilds once, hashes
  again; "builds `dist` twice" is loose.
- WP-5.5.4 `tests/docs/owner-links.test.ts:66-67` — the shared regex is widened to `WP-[\d.]+`,
  which also accepts a malformed id; it is the enabling fix for the dotted phase 4-5 ids and is
  not in the brief's file list.
