# Phase 5 — batch 2 (backends)

**When:** 2026-12-25. **Gate:** 1,896 tests (6 skipped), VERIFY PASSED.

## Merged

| WP | Backend | Diagnostics | Tests |
|---|---|---|---:|
| WP-088 | Rust — ownership and Arc mapping (Arc<Mutex<V>>, Rc<RefCell<V>>) | E9101–E9107 | backend/rust-ownership |
| WP-094 | SQL — CREATE TABLE schema module + SELECT query module | E9601–E9610 | backend/sql-emit |
| WP-095 | PHP — SetuValue + SetuRuntime shim, classes, match | E9701–E9708 | backend/php-emit |
| WP-096 | Ruby — module Setu, Struct.new, case/when | E9801–E9808 | backend/ruby-emit |
| WP-097 | Lua — local setu table shim, if-chain match | E9901–E9908 | backend/lua-emit |
| WP-098 | Dart — sealed class SetuValue, switch expression | E8962–E8970 | backend/dart-emit |

## Notes

- Collision fixed on merge: Dart and SQL both claimed E96xx; Dart moved to the free
  E8962–E8970 block inside the E89xx backend family.
- Lua: the image ships texlua (Lua 5.3) — the test runs the emitted fixtures when it finds it.

## Ledger

- merged 138 / 150; phase 5 = 12/24.
