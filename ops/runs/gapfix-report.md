# Gap fixes after phase 1

**When:** 2026-12-24, before phase 2. **Gate:** 308 tests, VERIFY PASSED.

| Gap (from phase1-report) | Fix |
|---|---|
| conformance runner skipped name resolution and type checking | `compileToJs` now runs resolveNames + typecheck; 20 new E30xx/E40xx reject cases; 7 old expectations retargeted |
| lexer had no `@` token | `@` lexed; E1014 fixture moved to `~`; atPat reachable from source; cst KNOWN_GAP removed |
| effect checking not implemented | `src/effects/` — effect sets, declared-effect check (E5001–E5004, E5008) — WP-033 |
| parser had no `?` / `if let` | parser + CST + AST (`tryExpr`, `ifLetExpr`), lowering, name resolution, typecheck; HIR lowering reports E2903 for now |
| catalogue generators not in tools/verify.sh | new gate step: style check + both catalogue `--check` runs |

## Still open

- 19 plan E30xx/E40xx codes not implemented; 5 implemented codes have no plan page.
- HIR/JS backend do not lower `?` or `if let` yet (E2903).
- Conformance runner: `run` cases are judged on "emitted" (the type checker is behind the core corpus — 66 of 200 core cases report an analysis diagnostic while still printing the right value).
- E2033/E2034 (effect names in the parser family) still not emitted.
