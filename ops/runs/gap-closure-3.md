# Gap closure — batch 3

**When:** 2026-12-26. **Gate:** 2,109 tests (6 skipped), VERIFY PASSED.

| Gap | What landed |
|---|---|
| GAP-9 | Python backend emits structs (class with fields, equality, printed form) and enums (tag + payload). E8971 stays for trait/impl/agent. The 26 core-corpus struct/enum cases now pass on py. |
| GAP-7 | List literals end to end: `[1, 2, 3]` and `[]` parse (GRAM-011), type as `list[T]`, lower to HIR and emit as `__setu.list(...)` in JavaScript. The other 15 backends report their own cannot-express code. |

## Integration notes

Both packages arrived with integration work: the list-literal agent ran out of time before it
returned the backend changes, so the 16 emitters, closure conversion, ownership, SIR lowering and
five test expectations were finished here; the Python package left three tests that used a struct
to exercise E8971 — they now use a trait.

## Still open

- `match` is still rejected by the JavaScript backend (E8902)
- the SIR lowering reports a list literal as SIR-LOWER-UNSUPPORTED
- 12 backends are structural-check-only in CI
