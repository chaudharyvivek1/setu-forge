# Phase 3 — complete

**When:** 2026-12-25. **Result:** 44/44 phase-3 work packages merged; 1239 tests; gate green.

## What landed in phase 3

- backends: Java (emitter, records/sealed/switch, virtual threads), Go (emitter, error returns,
  goroutines/channels) — five backends now: js, py, ts, java, go
- middle end: monomorphiser, closure conversion, 7 SIR passes (drop, match lowering, const fold,
  CSE, DCE, escape analysis, loop optimiser, inliner)
- tooling: LSP (diagnostics, hover, definition, references, code actions), incremental rebuild
  benchmark (1.2–3.8 ms on a 1,000-module edit vs the 200 ms gate), assumption log, constraint
  pins, gate runner (compile, affected tests, signature freeze, review gate), atomic step,
  mistake budget, handoff payload + resume, checkpoint resume, duplicate helper check,
  edge-case corpus (60), fleet (registry, delegation, budgets, owner check in CI, handoff
  validation), self-check (the five questions)
- docs: pitfalls guide, diagnostic family guide, backend feature matrix, stdlib effects guide,
  recovery runbook, owner links, doc link/count check in the gate

## Open gaps (from the batch reports)

- no HIR→SIR lowering: the SIR passes and the verifier are still library-only
- conformance runner compiles to JS only; Java/Go have no toolchain in CI
- the diagnostic catalogue covers E10xx–E40xx; E50xx/E89xx/W10xx have no generated pages
- several new diagnostic tables are not registered in tools/check-diagnostic-style.mjs
- docs count drift: docs/diagnostics/README.md and families.md say 113 pages, the folder has 111
