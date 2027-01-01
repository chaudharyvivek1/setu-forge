# WP-5.4.3 verify

- **Package:** WP-5.4.3 — Backend emit (stdlib-sync, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ ac516b12 (gate run here)
- **Commits verified:** ab1b0838 (`feat(stdlib-sync): atomic emit on the Rust and C++ backends`)
  plus the round 044 fix b24c8695 (`fix(rust-atomics): translate acquire_release per operation`);
  pre-change base 31f62ba4 (ab1b0838^)
- **Verified:** 2027-01-02, round 046, verify lane (re-verify after the round 043 BLOCK was fixed)
- **Acceptance test:** `tests/backend/rust-atomics.test.ts` and
  `tests/backend/cpp-atomics.test.ts` — "backend emit: parity test on both"

```
WP-5.4.3 verify
  gate: bash tools/verify.sh -> exit 0 (22 ok checks, VERIFY PASSED, no GATE FAILED line)
  before: node --test dist/tests/backend/rust-atomics.test.js at 31f62ba4 (ab1b0838^, worktree,
          head tests + sync-atomics fixtures copied in) -> fail (as expected): npm run build exit 2,
          TS2307 Cannot find module '../../src/backend/rust/atomic.js' (and cpp), TS2305 no exported
          member RUST_ATOMICS_SOURCE / CPP_ATOMICS_HEADERS / CPP_ATOMICS_SOURCE, TS2353 'atomics'
          does not exist in type RustRuntimeOptions / CppRuntimeOptions; the emitted .js then
          fails at import: exit 1, `# tests 1 / # pass 0 / # fail 1`,
          ERR_MODULE_NOT_FOUND dist/src/backend/rust/atomic.js (cpp: same, fail 1)
  after:  node --test dist/tests/backend/rust-atomics.test.js -> exit 0,
          `# tests 27 / # pass 26 / # fail 0 / # skipped 1` (SKIP no rustc on PATH);
          node --test dist/tests/backend/cpp-atomics.test.js -> exit 0,
          `# tests 27 / # pass 26 / # fail 0 / # skipped 1` (SKIP no g++ on PATH)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); setuc build of
          tests/fixtures/sync-atomics/01-counter.setu to rust and cpp -> 0 diagnostics
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ ac516b12

One sandbox call, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines and no `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the
plan consistent; docs site links; public site; HEAD authored as the owner
(vivekchaudhary.b@gmail.com); ledger valid (150 work packages covered, 0 missing, 0 invalid
status); typecheck (tsc --noEmit); build (tsc build); node --test (2609 tests, 2599 pass, 0 fail,
10 skipped); fleet owner check; fleet metrics; diagnostic style + the three catalogue sync
checks; real-program token benchmark; matmul scaling page in sync; determinism — byte-identical
rebuild `b9fd0ebd8d8344e05bde03363e458513e902121e3e71ed5fb3560932d0259780`.
The gate's "install dependencies (only if missing)" step produced no `ok:` line because
`node_modules` was already installed in this clone before the gate ran (that step runs `npm
install` only when `node_modules` is absent) — 22 of 22 executed checks ok.

## The round 043 blocker, re-checked at head

The blocker was: `RUST_MEMORY_ORDER.acquire_release` emitted the single `Ordering::AcqRel` for
every operation, and Rust's `AtomicI64::load` panics on `AcqRel` while `store` panics on
`Acquire`/`AcqRel`. At ac516b12 the fix b24c8695 adds `rustOrderingFor(op, order)`
(`src/backend/rust/atomic.ts:121`, table at :113-115):

- `setuc build tests/fixtures/sync-atomics/01-counter.setu --target rust` emits
  `setu_atomic_load(&c, core::sync::atomic::Ordering::Acquire)` for
  `c.load(memory_order.acquire_release)`; `store` with `relaxed` -> `Ordering::Relaxed`,
  `fetch_add` with `seq_cst` -> `Ordering::SeqCst`, a bare `load()` -> `Ordering::SeqCst`.
- The same fixture `--target cpp` emits `setu_rt::atomic_load(c, std::memory_order_acq_rel)` for
  the same `acquire_release` load, `std::memory_order_relaxed` / `std::memory_order_seq_cst`
  elsewhere — the same three orderings, name for name (WP-5.4.2 parity).
- The test now pins the per-operation expectations (`tests/backend/rust-atomics.test.ts`),
  including the `store` and `fetch_add` forms of `acquire_release`.

## Before / after evidence

- **Before:** worktree at 31f62ba4 (ab1b0838^) with the head's `tests/backend/rust-atomics.test.ts`,
  `tests/backend/cpp-atomics.test.ts` and the three `tests/fixtures/sync-atomics/*.setu` fixtures
  copied in. `npm run build` -> exit 2 (TS2307 / TS2305 / TS2353 / TS7006 as listed above).
  `node --test dist/tests/backend/rust-atomics.test.js` -> exit 1, `# tests 1 / # pass 0 /
  # fail 1`, `ERR_MODULE_NOT_FOUND .../dist/src/backend/rust/atomic.js`; cpp-atomics the same.
- **After:** at ac516b12, rust-atomics -> exit 0, 27 tests / 26 pass / 0 fail / 1 skipped;
  cpp-atomics -> exit 0, 27 tests / 26 pass / 0 fail / 1 skipped.
- **Skips (not passes):** the compile-and-run subtest in each file is skipped with its reason
  (`# SKIP no rustc on PATH`, `# SKIP no g++ on PATH`) — this sandbox has neither toolchain, so
  "compiles and runs on both" is NOT evidenced here; the structural parity assertions are.

## Scope check

- Files in ab1b0838: `src/backend/rust/atomic.ts`, `src/backend/rust/emit.ts`,
  `src/backend/rust/runtime.ts`, `src/backend/cpp/atomic.ts`, `src/backend/cpp/emit.ts`,
  `src/backend/cpp/runtime.ts`, `tests/backend/rust-atomics.test.ts`,
  `tests/backend/cpp-atomics.test.ts`, three `tests/fixtures/sync-atomics/*.setu`, `CHANGELOG.md`
  (one line). Fix b24c8695: `src/backend/rust/atomic.ts`, `tests/backend/rust-atomics.test.ts`.
  `docs/setu-plan/**` untouched. No other backend emits atomics.

## Verdict

**verified** — gate green (VERIFY PASSED, 22 of 22 executed checks ok, 2609 tests / 2599 pass /
0 fail), fails-before / passes-after proven on both acceptance test files, and the round 043
blocker is fixed: `acquire_release` is emitted per operation on Rust (`load` -> `Ordering::Acquire`,
`store` -> `Ordering::Release`, `fetch_add` -> `Ordering::AcqRel`) while C++ keeps
`std::memory_order_acq_rel`.
