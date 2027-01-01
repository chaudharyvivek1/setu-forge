# WP-5.4.4 verify

- **Package:** WP-5.4.4 — Model documentation (stdlib-sync, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ ac516b12 (gate run here)
- **Commits verified:** 97bb65b6 (`feat(docs): memory model page`) plus the round 044 fix
  83a8685d (`fix(docs): memory model page states the per-operation Rust acquire_release emit`);
  pre-change base 4c6ee1a2 (97bb65b6^)
- **Verified:** 2027-01-02, round 046, verify lane (re-verify after the round 044 BLOCK was fixed)
- **Acceptance test:** `tests/docs/memory-model.test.ts` — "memory model: the page is published
  and its links resolve" (1 test)

```
WP-5.4.4 verify
  gate: bash tools/verify.sh -> exit 0 (22 ok checks, VERIFY PASSED, no GATE FAILED line)
  before: node --test dist/tests/docs/memory-model.test.js at 4c6ee1a2 (97bb65b6^, worktree,
          head test copied in) -> fail (as expected): build exit 0, then `# tests 1 / # pass 0 /
          # fail 1`, AssertionError "the guide is missing:
          /scratch/work/base-544/docs/guides/memory-model.md"
          (docs/guides/memory-model.md does not exist at the base commit)
  after:  node --test dist/tests/docs/memory-model.test.js at ac516b12 -> exit 0,
          `# tests 1 / # pass 1 / # fail 0 / # skipped 0`
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); the brief names no CLI command
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ ac516b12

One sandbox call, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines and no `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync with the plan docs; docs/setu-plan consistent;
docs outside the plan consistent (WP-145); docs site links (WP-106); public site in docs/; HEAD
authored as the owner (vivekchaudhary.b@gmail.com); ledger valid (150 work packages, 0 missing,
0 invalid status); tsc --noEmit; tsc build; node --test (2609 tests, 2599 pass, 0 fail,
10 skipped); fleet owner check (WP-136); fleet metrics (WP-139); diagnostic style + the three
catalogue sync checks; real-program token benchmark (A-10); matmul scaling page in sync
(WP-5.3.4); determinism — byte-identical rebuild
`b9fd0ebd8d8344e05bde03363e458513e902121e3e71ed5fb3560932d0259780`.
The gate's "install dependencies (only if missing)" step produced no `ok:` line because
`node_modules` was already installed in this clone before the gate ran — 22 of 22 executed
checks ok.

## The round 044 blocker, re-checked at head

The blocker was: the ordering table gave the Rust emit for `memory_order.acquire_release` as the
single `Ordering::AcqRel` for every operation (wrong — Rust's `load` panics on `AcqRel`, `store`
panics on `AcqRel`), and "What is true today" claimed the emit as done while WP-5.4.3 was
`needs-fix`. At ac516b12 (fix 83a8685d, `docs/guides/memory-model.md`):

- Table row: `memory_order.acquire_release` | Rust emit `load` -> `Ordering::Acquire`, `store` ->
  `Ordering::Release`, `fetch_add` -> `Ordering::AcqRel` | C++ emit `std::memory_order_acq_rel`.
- "One model, two backends" now says `acquire_release` is translated per operation on Rust and
  names the reason (Rust's `AtomicI64::load` panics on `AcqRel`, its `store` panics on
  `Acquire`/`AcqRel`); the false "one-to-one" sentence is gone.
- "What is true today" states the same per-operation emit and that no other backend emits
  `atomic[T]` yet.
- The rebuilt site pages (`docs/guides-memory-model.html`, `docs/updates.html`,
  `docs/site/search.json`, `docs/languages-rust-compiler.html`) carry the same change, and the
  gate's public-site check passes.
- The documented mapping matches the code at head: `setuc build 01-counter.setu --target rust`
  emits `setu_atomic_load(&c, core::sync::atomic::Ordering::Acquire)` for
  `c.load(memory_order.acquire_release)` (WP-5.4.3 verify, same round).

## Before / after evidence

- **Before:** detached worktree at 4c6ee1a2 (97bb65b6^) with the head's
  `tests/docs/memory-model.test.ts` copied in. `docs/guides/memory-model.md` absent (`ls` -> No
  such file or directory). `npm run build` -> exit 0. `node --test
  dist/tests/docs/memory-model.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`,
  `AssertionError: the guide is missing: .../docs/guides/memory-model.md`.
- **After:** at ac516b12, `node --test dist/tests/docs/memory-model.test.js` -> exit 0,
  `# tests 1 / # pass 1 / # fail 0 / # skipped 0`. The test asserts: the page exists and is
  non-empty; its `**Owner:**` line links to
  `docs/setu-plan/07-engineering/workpackages/WP-5.4.4.md`; `docs/guides/README.md` links
  `memory-model.md`; the page states sequentially consistent by default, the `memory_order`
  argument and its three orderings (relaxed, acquire_release, seq_cst), and the E8xxx rule
  ("never by changing behaviour"); every internal link resolves and every diagnostic code it
  names has a plan page; `python3 tools/check_docs_extra.py` exits 0.

## Scope check

- Files in 97bb65b6: `docs/guides/memory-model.md` (new), `docs/guides/README.md`,
  `docs/README.md`, `CHANGELOG.md`, `tests/docs/memory-model.test.ts` (new),
  `tests/docs/owner-links.test.ts` (WP id regex widened to `WP-[\d.]+\.md`), and the rebuilt
  site (`docs/*.html`, `docs/site/search.json`, `docs/sitemap.xml`). Fix 83a8685d: the page and
  the rebuilt site pages. No file inside `docs/setu-plan/` was edited (the two `docs/setu-plan*`
  names in the commit are the generated site pages `docs/setu-plan.html` and
  `docs/setu-plan-index.html` at the docs root). No source change under `src/`.

## Verdict

**verified** — gate green (VERIFY PASSED, 22 of 22 executed checks ok, 2609 tests / 2599 pass /
0 fail), fails-before / passes-after proven on `tests/docs/memory-model.test.ts`, and the round
044 blocker is fixed: the page states the per-operation Rust `acquire_release` emit and matches
what WP-5.4.3 emits at head.
