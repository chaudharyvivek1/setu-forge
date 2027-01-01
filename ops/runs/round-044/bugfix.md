# bug-fix — round 044

Lane: bug-fix (`ops/lanes/bugfix.md`). Branch: `ai/phase-4-5`. Scope: phases 4-5.

`python3 tools/ledger.py next --status needs-fix --limit 3` returned WP-5.4.3 (Backend emit);
after that fix landed, the round-044 review of WP-5.4.4 (Model documentation) put it in
`needs-fix`, so both packages were handled this round.

## WP-5.4.3 — Backend emit (stdlib-sync, phase 5) — fix round 1

- **Finding (blocker):** `src/backend/rust/atomic.ts:97` — `RUST_MEMORY_ORDER.acquire_release` was
  the single `Ordering::AcqRel` for every operation, so the emitted Rust for an
  `acquire_release` load/store panicked at run time (Rust's `AtomicI64::load` panics on `AcqRel`,
  its `store` panics on `Acquire`/`AcqRel`); the C++ side (`std::memory_order_acq_rel`) is fine,
  so the two targets diverged on the same source.
- **Fix (b24c8695):** `src/backend/rust/atomic.ts` — added `RUST_ACQUIRE_RELEASE_ORDER`
  (`load` -> `Ordering::Acquire`, `store` -> `Ordering::Release`, `fetch_add` ->
  `Ordering::AcqRel`) and `rustOrderingFor(op, order)`, used by `rustAtomicLoad`,
  `rustAtomicStore` and `rustAtomicFetchAdd`; `relaxed` and `seq_cst` unchanged. Docblock and the
  mapping-table note updated. `tests/backend/rust-atomics.test.ts` — pinned expectations at the
  fixture text and the emitter-level functions now assert `Acquire` for an `acquire_release`
  load, and assert `Release` on a store and `AcqRel` on a fetch_add.
- **Probe:** `setuc build tests/fixtures/sync-atomics/01-counter.setu --target rust` ->
  `let n = setu_atomic_load(&c, core::sync::atomic::Ordering::Acquire);`; `node --test
  dist/tests/backend/{rust,cpp}-atomics.test.js` -> `# tests 54 / # pass 52 / # fail 0 /
  # skipped 2` (the 2 skips: no `rustc`, no `g++`).
- **Gate:** `bash tools/verify.sh` -> exit 0 (VERIFY PASSED, 23 of 23 checks).
- **Verdict:** fixed; status -> `implemented`. Nits not addressed (not blocking).

## WP-5.4.4 — Model documentation (stdlib-sync, phase 5) — fix round 1

- **Finding (blocker):** `docs/guides/memory-model.md:35` (with `:45-47`, `:89`) — the ordering
  table gave the Rust emit for `memory_order.acquire_release` as the single `Ordering::AcqRel`
  for every operation, contradicting its own Meaning cell; the "one-to-one" sentence and the
  "What is true today" line repeated it.
- **Fix:** `docs/guides/memory-model.md` — the Rust column now reads `load` -> `Ordering::Acquire`,
  `store` -> `Ordering::Release`, `fetch_add` -> `Ordering::AcqRel` (C++ unchanged); the "One
  model, two backends" section states the per-operation translation and why (Rust's load/store
  panic on `AcqRel`); "What is true today" states the same for the WP-5.4.3 emit. Site rebuilt
  (`node docs/site/build.mjs`: `docs/guides-memory-model.html`, `docs/site/search.json`,
  `docs/languages-rust-compiler.html` line count, `docs/updates.html`).
- **Gate:** `bash tools/verify.sh` -> exit 0 (VERIFY PASSED, 23 of 23 checks).
- **Verdict:** fixed; status -> `implemented`. Nits not addressed (not blocking).
