# WP-5.4.4 review (re-review after fix round)

- **Package:** WP-5.4.4 — Model documentation (stdlib-sync, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 48244fac — implementing commit 97bb65b6 (`feat(docs): memory model
  page`, base 4c6ee1a2) plus the round 044 fix 83a8685d: `docs/guides/memory-model.md` (new,
  105 lines, GUIDE-004), `docs/guides/README.md` (+1 row), `docs/README.md` (guide count),
  `CHANGELOG.md:9` one line, `tests/docs/memory-model.test.ts` (new, 155 lines),
  `tests/docs/owner-links.test.ts:67` (+3/-1), and the `node docs/site/build.mjs` rebuild
  (`docs/guides-memory-model.html`, `docs/updates.html`, `docs/site/search.json`,
  `docs/sitemap.xml`).
- **Reviewed:** 2027-01-02, round 046, review lane — reviewer sub-agent pass + lane re-check at
  head. Medium risk — one reviewer pass (not one of the high-risk 4.4 / 4.5 / 5.1 / 5.2 / 5.3
  packages).
- **Prior review:** round 044 returned **BLOCK** on one blocker (`docs/guides/memory-model.md:35`
  gave `memory_order.acquire_release` the Rust emit `Ordering::AcqRel` for every operation, which
  panics on Rust's `load` / `store`; `:45-47` and `:89` repeated it). Fix commit 83a8685d landed;
  round 046 verify re-checked it against the code.

## Verdict

**SHIP** — 0 blockers (the round 044 blocker is closed), 4 nits.

## Prior blocker — closed

`docs/guides/memory-model.md:35` now reads `memory_order.acquire_release` -> Rust `load` ->
`Ordering::Acquire`, `store` -> `Ordering::Release`, `fetch_add` -> `Ordering::AcqRel`; C++
keeps `std::memory_order_acq_rel`. `:46-51` states the per-operation translation and why
(Rust's `AtomicI64::load` panics on `AcqRel`, `store` panics on `Acquire`/`AcqRel`), and
`:93-96` ("What is true today") repeats it. That matches the code at head:
`src/backend/rust/atomic.ts:112` (`RUST_ACQUIRE_RELEASE_ORDER`) and `:121` (`rustOrderingFor`),
and the emitted `01-counter.setu` (`Ordering::Acquire` on the load). No stale `Ordering::AcqRel`
claim for `acquire_release` remains on the page (only the `fetch_add` role and the correct
per-operation sentences).

## Findings (nits only)

- [nit] `docs/guides/memory-model.md:75-77` — "Each primitive of `std.sync` — `Mutex`,
  `channel`, `atomic`, `Once`, `Barrier`, the thread pool and the work-stealing deque — states,
  on its own page, whether it is fair ...": the plan has one std.sync page
  (`docs/setu-plan/03-stdlib/sync.md`), no page per primitive. Reword to "the plan requires
  each primitive to document its fairness and memory order, and the implemented primitives in
  `src/stdlib/sync/` carry that statement in their 'Fairness and memory order' comment" (the
  next sentence at :77-78 already says the second half). Carried from round 044.
- [nit] `tests/docs/owner-links.test.ts:67` — the owner-link regex is widened to
  `WP-[\d.]+\.md`, outside brief §3 (needed for the dotted WP-5.4.4 id), but `[\d.]+` also
  matches `WP-5..4.md` / `WP-.4.md`. Use `WP-\d+(?:\.\d+)*\.md`. Carried from round 044.
- [nit] `docs/sitemap.xml:3` — every `<lastmod>` is `2027-01-01`, produced by `new Date()` at
  `docs/site/build.mjs:1052`, so the committed file changes on any rebuild the next day. The
  generator is pre-existing and not introduced here, but it is a timestamp in a committed
  generated artifact: derive `lastmod` from the source page's last commit date.
- [nit] `docs/benchmark-matmul-scaling.html` (new in 97bb65b6) — swept in by the site rebuild
  although its source `docs/benchmark/matmul-scaling.md` is WP-5.3.4's; generated output, not a
  hand edit, no change needed — just note the diff carries another package's built page.

## Scope check

In brief: `docs/guides/memory-model.md` (new, the one page: default sequentially consistent,
the `memory_order` argument and the three orderings of WP-5.4.2, the per-target guarantee, the
E8xxx rule, E6006 / E6014 / E6015, an `**Owner:**` link to the WP-5.4.4 plan page),
`docs/guides/README.md` (one row), `docs/README.md` (the guide count line, which
`tools/check_docs_extra.py` now reports 0 wrong), `CHANGELOG.md:9` (one line),
`tests/docs/memory-model.test.ts` (the acceptance test the brief names), the rebuilt site
(`docs/*.html`, `docs/sitemap.xml`, `docs/site/search.json`). `git diff main...ai/phase-4-5 --
docs/setu-plan` shows no hand edit to the plan document set. No compiler-source change, no new
dependency, no new diagnostic code, no TODO, no commented-out code. Out of the brief §3 file
list: `tests/docs/owner-links.test.ts:67` (one-line regex widening, needed for the dotted owner
link; nit above).

## Verifier block (quoted)

```
WP-5.4.4 verify
  gate: bash tools/verify.sh -> exit 0 (23 of 23 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: node --test dist/tests/docs/memory-model.test.js at 4c6ee1a2 (97bb65b6^, worktree,
          head test copied in) -> fail (as expected): `# tests 1 / # pass 0 / # fail 1`,
          AssertionError "the guide is missing: .../docs/guides/memory-model.md"
  after:  node --test dist/tests/docs/memory-model.test.js at 63118c67 -> exit 0,
          `# tests 1 / # pass 1 / # fail 0 / # skipped 0`
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); the brief names no CLI command
  failed checks: none
```

(`ops/verifies/WP-5.4.4.md`, round 046 verify at ac516b12; gate exit 0, 22 of 22 executed
checks ok, 2609 tests / 2599 pass / 0 fail / 10 skipped.)

## Lane run

At head 48244fac: `node --test dist/tests/docs/memory-model.test.js` -> `# tests 1 / # pass 1 /
# fail 0`; `node --test dist/tests/docs/site.test.js dist/tests/docs/owner-links.test.js` ->
4 tests / 4 pass / 0 fail; `python3 tools/check_docs_extra.py` -> exit 0 (648 links checked, 0
broken; 79 counts checked, 0 wrong, 0 drift; docs beyond the plan: ok). The reviewer sub-agent
re-read the page against `src/backend/rust/atomic.ts:112` and the emitted fixture and returned
**SHIP**, 0 blockers, 4 nits (the four above).
