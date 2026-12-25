# Phase 3 — batch 1

**When:** 2026-12-25. **Gate:** 705 tests (1 skipped), VERIFY PASSED.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-049 | `src/backend/java/{emit,runtime}.ts` — Java 17 emitter, E8981–E8986 | backend/java-emit |
| WP-052 | `src/backend/go/{emit,runtime}.ts` — Go emitter, E8991–E8996 | backend/go-emit |
| WP-055 | `src/mono/` — monomorphiser, mangle, depth bound 64 | mono/monomorphise |
| WP-056 | `src/closures/convert.ts` — closure conversion | closures/convert |

## Notes

- WP-049: a JDK was fetched into /scratch/work to validate; without a JDK the run subtest skips.
- WP-052: no Go toolchain in the sandbox (egress blocked) — structural check + tree-sitter parse.
- WP-055: own IR (no instantiation syntax in the grammar); E4032 new for the bound.
- WP-056: W1047 provisional for mutable capture.

## Ledger

- merged 58 / 150; phase 3 = 4/44.
