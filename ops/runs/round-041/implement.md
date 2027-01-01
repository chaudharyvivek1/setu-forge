# implement — round 041

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 5` returned WP-5.4.4 (Model
documentation), WP-5.5.1, WP-5.5.2, WP-5.5.3, WP-5.5.4. WP-5.4.4 is medium risk (branch 5.4),
not in the high-risk tier (4.4, 4.5, 5.1, 5.2, 5.3), so two packages were allowed; this run
took WP-5.4.4 only.

## WP-5.4.4 — Model documentation

- status: `briefed` -> `in-progress` -> `implemented` (cycle 41)
- commit: on `ai/phase-4-5` (page, index, changelog, test, rebuilt site); the ledger and this
  report in the `chore(ledger)` commit that follows it
- files:
  - `docs/guides/memory-model.md` (new) — the one page: sequentially consistent by default, the
    `memory_order` argument and its three orderings (`relaxed`, `acquire_release`, `seq_cst`)
    and their emit to Rust `Ordering::*` and C++ `std::memory_order_*`, the E8xxx rule for a
    target that cannot express an ordering, the fairness and memory order of every `std.sync`
    primitive (STD-042), and E6006 / E6014 / E6015; `**Owner:**` links
    `docs/setu-plan/07-engineering/workpackages/WP-5.4.4.md`
  - `docs/guides/README.md` — one row in the guide table
  - `docs/README.md` — the guides count line (`docs/guides` holds 11 pages)
  - `CHANGELOG.md` — one line
  - `docs/*.html`, `docs/site/search.json` — rebuilt with `node docs/site/build.mjs` (new
    `docs/guides-memory-model.html`; the nav on every page lists the new guide; also picks up
    `docs/benchmark-matmul-scaling.html` for the WP-5.3.4 page that had not been built yet)
  - `tests/docs/memory-model.test.ts` (new) — the acceptance test
  - `tests/docs/owner-links.test.ts` — **scope growth, one line**: the owner-link check required
    an owner link to match `WP-\d+\.md`, which no phase 4-5 id matches (`WP-5.4.4` has dots), so
    the brief's "Owner link to the WP-5.4.4 plan page" could not pass that test. The regex is
    widened to `WP-[\d.]+\.md`. Nothing else in the test changed.
- test: `tests/docs/memory-model.test.ts` — "memory model: the page is published and its links
  resolve": the page exists, its `**Owner:**` link resolves to the WP-5.4.4 plan page,
  `docs/guides/README.md` links it, the page states the default (sequentially consistent), the
  `memory_order` argument and its three orderings, and the E8xxx "never by changing behaviour"
  rule, every internal link resolves, every diagnostic code it mentions has a plan page, and
  `python3 tools/check_docs_extra.py` exits 0. Fails before (no page), passes after.
- gate: `bash tools/verify.sh` — VERIFY PASSED, exit 0, on `ai/phase-4-5`.
- note: the brief's open question on the page's location is answered by the brief itself
  (`docs/guides/`); the page states the plan's guarantee and a short "What is true today"
  section (atomic type, memory_order argument, Rust/C++ emit; no other backend emits atomics).
