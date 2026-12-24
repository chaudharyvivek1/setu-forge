# Changelog

All notable changes to Setu Forge. One line per merged work package, newest first.

## Unreleased

- WP-114: checkpoint schema and writer
- WP-111: progress ledger format, parser and writer
- WP-045: content hashing and cache invalidation
- WP-042: token benchmark task set and grader
- WP-048: setuc fmt command and editor config
- WP-046: build driver and target selection
- WP-044: incremental query graph (content-hash invalidation, early cutoff)
- WP-041: module summary cache and content hash
- WP-047: setuc CLI — check, build, run, explain (text/json/sarif)
- WP-040: module summary format and emitter
- WP-039: TypeScript type emission and tsc check
- WP-037: Python runtime shim — Result/Option
- WP-038: TypeScript backend emitter (typed output, tsc-checked)
- WP-036: Python backend emitter (runs Python 3)
- WP-035: contract checker and proof obligations
- WP-034: capability check on the effect checker
- WP-033: effect checker — effect sets and declared effects (gap fix)
- Gap fixes: conformance pipeline runs name resolution + typecheck; lexer `@`; parser `?` and `if let`; diagnostic docs in the gate
- WP-025: SIR textual snapshot helper and goldens
- WP-021: diagnostic catalogue E30xx and E40xx (41 pages, generated)
- WP-020: diagnostic catalogue E10xx and E20xx (70 pages, generated)
- WP-019: diagnostic message style guide, style checker, message catalogue
- WP-016: Option/Result ergonomics (`?`, `??`, unwrap_or, if let)
- WP-015: trait resolution and bounds
- WP-014: pattern matrix and exhaustiveness (W1006, E4031)
- WP-013: type inference for let bindings and closures
- WP-032: 209 type/error conformance corpus cases
- WP-031: 200 core language conformance corpus cases
- WP-028: JS backend module layout and imports
- WP-012: type checker for declarations and generics
- WP-030: conformance corpus format and runner
- WP-029: Source Map v3 writer (VLQ)
- WP-027: JS backend types — structs, enums, Option/Result, runtime shim
- WP-011: type checker for expressions (E40xx)
- WP-026: JavaScript backend emitter (expressions, statements, runtime shim)
- WP-024: SIR verifier (14 checks, SIR-E001..E014)
- WP-018: diagnostic JSON and SARIF 2.1.0 renderers
- WP-010: type representation and unification
- WP-023: SIR instruction set (84 opcodes) and textual printer/parser
- WP-022: HIR node set and lowering from the AST
- WP-017: shared diagnostic record and text renderer
- WP-009: name resolution and symbol table (E3001–E3003)
- WP-008: module graph and import resolver (E3004, E3005, E3006, E3007)
- WP-007: typed AST node set and CST→AST lowering
- WP-006: formatter with round-trip property (T-007)
- WP-005: CST builder and losslessness property (T-006)
- WP-004: parser for declarations, types and patterns (E2005–E2012, E2021, E2022)
- WP-003: parser for expressions and statements, lossless CST
- WP-002: lexer — tokens, spans and E10xx diagnostics
- WP-001: grammar file v0.1 and its generator
- Repo scaffold: plan docs, agent fleet registry, cycle runbook, ledger, verification gate, CI.
