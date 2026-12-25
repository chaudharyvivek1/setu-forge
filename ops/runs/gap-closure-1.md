# Gap closure — batch 1

**When:** 2026-12-26. **Gate:** 2,057 tests (6 skipped), VERIFY PASSED.

The ledger is complete (150/150); these close gaps the final report recorded.

| Gap | What landed |
|---|---|
| GAP-1 | `src/sir/lower.ts` — `lowerHirToSir` (297 corpus fixtures lower clean, 295 verify) and `lowerAndOptimise`, which runs the existing SIR passes and re-verifies after each |
| GAP-3 | `tools/gen-diagnostic-catalogue-new.mjs` — 184 new catalogue pages (111 → 295), `--check` in the gate |

## Still open

- the SIR lowering is a library: `setuc` does not run it yet (no CLI wiring)
- conformance runner compiles to JS only
- the remaining diagnostic tables are still not registered in `tools/check-diagnostic-style.mjs`
