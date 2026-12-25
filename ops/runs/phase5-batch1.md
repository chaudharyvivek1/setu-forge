# Phase 5 — batch 1 (backends)

**When:** 2026-12-25. **Gate:** 1,796 tests (6 skipped), VERIFY PASSED.

## Merged

| WP | Backend | Diagnostics | Tests |
|---|---|---|---:|
| WP-087 | Rust — one `V` enum value model, Rc closures | E9101–E9107 | backend/rust-emit |
| WP-089 | C# — records, sealed records, switch expression | E9201–E9207 | backend/cs-emit |
| WP-090 | C++ — std::expected, std::optional, variant enums | E9301–E9313 | backend/cpp-emit |
| WP-091 | Swift — indirect enum value model, switch | E9401–E9408 | backend/swift-emit |
| WP-092 | Kotlin — data classes, sealed classes, suspend fun | E9501–E9509 | backend/kotlin-emit |
| WP-093 | WASM — .wat, linear memory, bump allocator, table | E8941–E8949 | backend/wasm-emit |

No toolchain for any of the six in CI: the checks are structural (plus out-of-band
validation the agents ran: C++ under Clang 18, WASM assembled and executed).

## Ledger

- merged 132 / 150; phase 5 = 6/24.
