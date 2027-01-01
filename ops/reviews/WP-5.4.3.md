# WP-5.4.3 review (re-review after fix round)

- **Package:** WP-5.4.3 — Backend emit (stdlib-sync, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 48244fac — implementing commit ab1b0838 (base 31f62ba4) plus the
  round 044 fix b24c8695: `src/backend/rust/atomic.ts` (`RUST_ACQUIRE_RELEASE_ORDER` :112,
  `rustOrderingFor` :121), `src/backend/rust/emit.ts` (+165), `src/backend/rust/runtime.ts`
  (+99, `RUST_ATOMICS_SOURCE`), `src/backend/cpp/atomic.ts` (new, 272 lines),
  `src/backend/cpp/emit.ts` (+177), `src/backend/cpp/runtime.ts` (+73, `CPP_ATOMICS_SOURCE`,
  `CPP_ATOMICS_HEADERS`), `tests/backend/rust-atomics.test.ts` (new), `tests/backend/
  cpp-atomics.test.ts` (new), three `tests/fixtures/sync-atomics/*.setu`, `CHANGELOG.md:10`
  one line.
- **Reviewed:** 2027-01-02, round 046, review lane — reviewer sub-agent pass + lane re-check at
  head. Medium risk — one reviewer pass (not one of the high-risk 4.4 / 4.5 / 5.1 / 5.2 / 5.3
  packages).
- **Prior review:** round 043 returned **BLOCK** on one blocker (`src/backend/rust/atomic.ts:97`
  mapped `memory_order.acquire_release` to the single `Ordering::AcqRel` for every operation;
  Rust's `AtomicI64::load` panics on `AcqRel` and `store` panics on `Acquire`/`AcqRel`). Fix
  commit b24c8695 landed; round 046 verify re-checked the fix.

## Verdict

**SHIP** — 0 blockers (the round 043 blocker is closed), 6 nits.

## Prior blocker — closed

`src/backend/rust/atomic.ts:112` adds `RUST_ACQUIRE_RELEASE_ORDER` = `load` ->
`Ordering::Acquire`, `store` -> `Ordering::Release`, `fetch_add` -> `Ordering::AcqRel`, and
`rustOrderingFor` (:121-122) routes only `acquire_release` through it; the three emit helpers
call it (`rustAtomicLoad` :243, `rustAtomicStore` :254, `rustAtomicFetchAdd` :264).
`RUST_MEMORY_ORDER.acquire_release` (:99-103) stays `Ordering::AcqRel` as the read-modify-write
form, with the limitation stated at :95-98. Re-run at head: `setuc build
tests/fixtures/sync-atomics/01-counter.setu --target rust` emits
`setu_atomic_load(&c, core::sync::atomic::Ordering::Acquire)` for the
`c.load(memory_order.acquire_release)` at fixture :12, `Ordering::Relaxed` for the relaxed
store, `Ordering::SeqCst` for the seq_cst `fetch_add` and the bare `load()`. The same fixture
`--target cpp` keeps `setu_rt::atomic_load(c, std::memory_order_acq_rel)` — valid C++ and the
same three roles, so the two targets agree. Pinned expectations updated at
`tests/backend/rust-atomics.test.ts:123` (fixture text) and :488-499 (the load / store /
fetch_add forms of `acquire_release`), :386-389.

## Findings (nits only)

- [nit] `src/backend/rust/atomic.ts:279` — `rustOrderingText` is exported and nothing calls it
  (grepped `src/` and `tests/`), and it still returns `RUST_MEMORY_ORDER[order]` — i.e.
  `Ordering::AcqRel` for `acquire_release`, with no operation argument — so a future caller
  would reintroduce the round 043 panic. Delete it, or give it the `op` parameter and route it
  through `rustOrderingFor`.
- [nit] `tests/backend/rust-atomics.test.ts:21` — the file header still states
  `memory_order.acquire_release -> core::sync::atomic::Ordering::AcqRel`, the pre-fix mapping;
  b24c8695 did not update the header. Replace it with the three per-operation names.
- [nit] `src/backend/cpp/atomic.ts:162` — the table note says the three roles are "the same
  three roles Rust's Ordering::AcqRel has"; after the fix that is only the `fetch_add` role.
  Name Rust's Acquire / Release / AcqRel.
- [nit] `CHANGELOG.md:10` — the WP-5.4.3 entry still records
  `acquire_release -> ... Ordering::AcqRel`; b24c8695 did not touch the CHANGELOG. Append the
  per-operation emit to that line.
- [nit] `src/backend/rust/emit.ts:914` — `let mut c = setu_atomic_new(&V::Int(1));` for
  `let mut c: atomic[int] = 1`: the shim takes `&core::sync::atomic::AtomicI64`, so the `mut`
  is never needed and rustc will warn. Emit `let` for an atomic binding. (Carried from round
  043.)
- [nit] `src/backend/cpp/atomic.ts:102` — the helper names hardcode the `setu_rt::` prefix
  instead of the emitter's `RT` constant; correct today, would drift if the namespace changed.
  (Carried from round 043.)

## Scope check

In brief: ab1b0838 + b24c8695 touch exactly the files brief §3 names —
`src/backend/{rust,cpp}/{atomic,emit,runtime}.ts`, `tests/backend/{rust,cpp}-atomics.test.ts`,
three `tests/fixtures/sync-atomics/*.setu` (brief §4 names one fixture; the other two are test
support for `atomic[bool]` and the omitted ordering) and one `CHANGELOG.md` line.
`git show --name-only` for both commits has zero `docs/setu-plan/**` paths, zero
`package*.json` paths, no other backend's emit. No new dependency, no TODO, no commented-out
code, no `Date` / `Math.random`; the ordering tables are fixed `Readonly<Record<...>>`
constants so the output is deterministic. No new E-code: E9102 (Rust) / E9302 (C++) are the
backends' existing codes, each naming its target.

## Verifier block (quoted)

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

(`ops/verifies/WP-5.4.3.md`, round 046 verify at ac516b12; gate exit 0, 22 of 22 executed
checks ok, 2609 tests / 2599 pass / 0 fail / 10 skipped, determinism byte-identical rebuild
`b9fd0ebd…9780`.)

## Lane run

At head 48244fac: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/backend/rust-atomics.test.js dist/tests/backend/cpp-atomics.test.js` -> 27 + 27
tests, 26 + 26 pass, 0 fail, 1 + 1 skipped (`no rustc on PATH`, `no g++ on PATH`).
`setuc build` of `01-counter.setu` at head emits `Ordering::Acquire` on the `acquire_release`
load on Rust and `std::memory_order_acq_rel` on C++. The reviewer sub-agent re-ran the same at
head and returned **SHIP**, 0 blockers, 6 nits (the six above).
