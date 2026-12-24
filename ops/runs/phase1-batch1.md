# Phase 1 — first batch (manual run, lanes paused)

**When:** 2026-12-24, after phase 0.
**Result:** 4 of 24 phase-1 packages merged into `main`; 79 tests green; gate green.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-009 | `src/frontend/symbols.ts`, `name-resolution.ts` (E3001–E3003) | name-resolution |
| WP-017 | `src/diagnostics/record.ts`, `text.ts` | diagnostics/text |
| WP-022 | `src/hir/hir.ts`, `lower.ts` (62 HIR kinds) | hir/lower |
| WP-023 | `src/sir/instructions.ts` (84 opcodes), `text.ts` | sir/text |

## Gate

- `bash tools/verify.sh` → VERIFY PASSED (79 tests, byte-identical rebuild)

## Notes / gaps

- WP-009: `pub(crate)` has no grammar production yet; hoisting/block-scope rules chosen and tested
  (the plan does not state them); E3008 emitted for an unresolved type name.
- WP-017: shared record carries a location; the per-pass records are unchanged (not migrated).
- WP-022: `macroDecl` lowers to an E2903 diagnostic (macro expansion runs before HIR); no type
  inference yet (PASS-010).
- WP-023: terminator/effect flags are a documented classification (the instruction pages do not
  state them); the textual form covers WP-025's scope too.
- Lexer still has no `@` token; parser still has the `(`/`[` newline-continuation quirk.

## Ledger

- merged 12 / 150; phase 0 = 8/8, phase 1 = 4/24.
