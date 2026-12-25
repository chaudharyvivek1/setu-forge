# Phase 5 — complete (the plan is done)

**When:** 2026-12-26. **Result:** 24/24 phase-5 work packages merged; 150/150 overall; 2,041 tests.

## What landed in phase 5

- **backends**: Rust (+ ownership/Arc), C#, C++, Swift, Kotlin, WASM, SQL, PHP, Ruby, Lua, Dart,
  Zig — 17 emitters in `src/backend/`
- **testing**: differential fuzzer (js vs py, seeded), mutation testing on the type checker,
  bounded model checking of the concurrency lowering, formal proof obligations (19, over 24,580
  cases), per-target performance benchmark (js 203 ms, py ×4.6)
- **docs and release**: docs site generator + link check in the gate, 200-example teaching set,
  migration guide + deprecation tooling, release checklist + artifact hashes
- **bootstrap**: `bootstrap/lexer.setu` — a Setu-written lexer that compiles and runs

## The bugs found on the way

- the Rust emitter needed four fixes the local sandbox could not see (no rustc there): a missing
  `;`, `setu_print` taking only `&V`, a `let` bound to a parameter reference, a print as a block
  tail — all caught by the Rust compile subtest in CI.
- Dart and SQL both claimed E96xx; Dart moved to E8962–E8970.
- WP-088 needed a blanket `SetuPrintable` impl for `&T`.
