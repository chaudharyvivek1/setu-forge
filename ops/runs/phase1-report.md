# Phase 1 — complete

**When:** 2026-12-24 (manual run, lanes paused).
**Result:** all 24 phase-1 work packages merged; 283 tests green; gate green.

## What the compiler does now

- frontend: lexer, parser, CST, AST, name resolution, import resolver, formatter
- types + typecheck: type model, unification, expression/declaration checking, let/closure
  inference, exhaustiveness, traits, Option/Result ergonomics
- middle end: HIR, SIR (84 opcodes, textual form, verifier, snapshots)
- diagnostics: record, text, JSON, SARIF, style checker, 111 catalogue pages
- JS backend: expressions, statements, types, module layout, runtime shim
- source map writer, conformance corpus (409 cases) and runner

## Exit criteria (plan: roadmap phase 1)

- one target passes the corpus → JS runs the 200 core cases; runner green
- 300 diagnostics documented → 101 implemented codes with generated pages + 320 plan pages
- conformance corpus green → `tests/conformance/corpus-*.test.ts`

## Open gaps

- conformance runner does not run name resolution / type checking yet (E30xx/E40xx not reachable)
- 19 plan E30xx/E40xx codes unimplemented; 5 implemented codes lack a plan page
- effect checking is not implemented (E2033/E2034)
- parser: no `?` operator, no `if let`; `@` not lexed
- catalogue generators not wired into tools/verify.sh

## Ledger

- merged 32 / 150; phase 0 = 8/8, phase 1 = 24/24; next: phase 2 (WP-033 …).
