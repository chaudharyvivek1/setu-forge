# WP-5.5.4 verify

- **Package:** WP-5.5.4 — Document the guarantee (numeric, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 8937ec80 (gate run here)
- **Implementing commit:** 55ba25f0 (`docs(determinism): the determinism and replay guarantee
  page`); pre-change base 3191d074 (55ba25f0^)
- **Verified:** 2027-01-02, round 049, verify lane
- **Acceptance test:** `tests/docs/determinism.test.ts` — "determinism guarantee: the page is
  published and its links resolve" (1 test in the file)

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

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 8937ec80

One sandbox call, exit 0, result line `VERIFY PASSED`, 23 `ok:` lines and 0 `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync with the plan docs (1017 agents, 190 work
packages, 320 diagnostics); docs/setu-plan consistent; docs outside the plan consistent (WP-145);
docs site links (WP-106); public site; HEAD authored as the owner (vivekchaudhary.b@gmail.com);
ledger valid (150 work packages, 0 missing, 0 invalid status); npm install; tsc --noEmit;
tsc build; node --test (2612 tests, 2602 pass, 0 fail, 10 skipped); fleet owner check (WP-136);
fleet metrics (WP-139); diagnostic style + the three catalogue sync checks; real-program token
benchmark (A-10); matmul scaling page in sync (WP-5.3.4); determinism — byte-identical rebuild
`2cb7495212afb4b9963072a6626966a25ae64585d9b39bc0c954073993daec28`.

## Before / after evidence

- **Before:** worktree at 3191d074 (55ba25f0^) with the head `tests/docs/determinism.test.ts`
  copied in; `docs/guides/determinism.md` does not exist there. `npm run build` -> exit 0.
  `node --test dist/tests/docs/determinism.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`,
  first failure `not ok 1 - determinism guarantee: the page is published and its links resolve`,
  `AssertionError`, "the guide is missing: .../docs/guides/determinism.md".
- **After:** at 8937ec80, `node --test dist/tests/docs/determinism.test.js` -> exit 0,
  `# tests 1 / # pass 1 / # fail 0 / # skipped 0`. The test checks: the page exists and is not
  empty; its `**Owner:**` front-matter line links to
  `docs/setu-plan/07-engineering/workpackages/WP-5.5.4.md`; `docs/guides/README.md` indexes it;
  the page states the guarantee (byte-identical build, principles 5 / VER-009; same tokens at
  any thread count, WP-5.5.1 and WP-5.5.2; replay VER-010 / T-049) and what is not
  deterministic; every internal link resolves; `python3 tools/check_docs_extra.py` exits 0.

## What the page says (read, not inferred)

`docs/guides/determinism.md` (92 lines, GUIDE-005): **Owner:** link to WP-5.5.4; sources
principles.md (principle 5), determinism.md (VER-009), replay.md (VER-010), T-049.md, rand.md
(STD-040), random-effect.md (LANG-093). "What is guaranteed": deterministic by default (same
source + same compiler version -> same bytes; the gate builds `dist` twice and compares the
hash); VER-009 byte-identical output; the same tokens at any thread count via WP-5.5.1
(`REDUCTION_BLOCK` 64, fixed pairwise order) and WP-5.5.2 (the one seed); replay VER-010 /
T-049 and the repro test (WP-5.5.3). It also states what is not deterministic (randomness is
deterministic only when seeded, LANG-093; no guarantee is claimed beyond principles 5 and
VER-009/010). Listed in `docs/guides/README.md`; `docs/README.md` guides count is 12; the site
`docs/*.html` rebuilt.

## Note (not a blocker)

55ba25f0 also committed `tools/__pycache__/ledger.cpython-312.pyc`, a stray Python bytecode
file. It does not fail the gate; it should not be in the tree.

## Scope check

- Files in 55ba25f0: `docs/guides/determinism.md` (new), `docs/guides/README.md`, `docs/README.md`
  (count), `CHANGELOG.md` (one line), `tests/docs/determinism.test.ts` (new), the rebuilt site
  under `docs/*.html`, `docs/site/search.json`, `docs/sitemap.xml`, `ops/ledger.json`, and the
  stray `tools/__pycache__/ledger.cpython-312.pyc`. `docs/setu-plan/**` untouched (only the
  generated `docs/setu-plan*.html` site pages changed).
- Out of scope, untouched: fixed reduction order (WP-5.5.1), seed plumbing (WP-5.5.2), the repro
  test (WP-5.5.3), the memory model page (WP-5.4.4), any code change.

## Verdict

**verified** — gate green (VERIFY PASSED, 23 of 23 executed checks ok, 2612 tests / 2602 pass /
0 fail), fails-before / passes-after proven on `tests/docs/determinism.test.ts`, the page carries
the owner link and states both the guarantee and what is not deterministic.
