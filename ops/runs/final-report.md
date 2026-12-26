# Setu Forge — the plan is complete

**When:** 2026-12-26. **150 of 150 work packages merged, plus nine gap-closure packages and six audit fix batches. 2,242 tests. The gate is green.**

## By phase

| Phase | Packages | Result |
|---|---:|---|
| 0 | 8/8 | repository, plan import, ops layer, the gate |
| 1 | 24/24 | frontend: lexer, parser, CST, AST, names, types, effects, HIR |
| 2 | 22/22 | SIR, passes, backends (js, py, ts), diagnostics, conformance, benchmark |
| 3 | 44/44 | Java and Go backends, middle end, LSP, long-task tooling, fleet, docs |
| 4 | 28/28 | ownership and concurrency checks, agent language and runtime, replay, benchmarks |
| 5 | 24/24 | 12 more backends, fuzzing, proofs, model checking, docs site, release, bootstrap |

## What exists today

- a compiler in TypeScript (`src/`, 100k+ lines): lexer → parser → CST → AST → names → types →
  effects → HIR → SIR → passes → **17 backends**
- a conformance corpus (489 cases), the diagnostics catalogue, the docs site, the teaching set
- long-task tooling: ledger, checkpoint + resume, assumption log, constraint pins, gate runner,
  atomic step, mistake budget, handoff payload, self-check
- the fleet tooling: registry from the plan documents, delegation tree, budgets, owner check
  (in the gate), duplicate-work detector, metrics page
- an agent runtime: scheduler, handoff queue, trace sink, policy, memory store, replay

## Gap closures (after the plan)

Nine packages closed gaps the final audit recorded: HIR→SIR lowering and `setuc sir`, multi-target
conformance, all 40 diagnostic record tables registered, catalogue pages for every family (310
pages), Python structs and enums, list literals end to end, `match` and enum variants on the JS
target, `defer`, `break`/`continue`, list patterns in the SIR, the immutable-`let` bug (E4026),
and the pitfalls/teaching-set refresh. See `ops/runs/gap-closure-1.md` … `gap-closure-6.md`.

## Known gaps (recorded, not hidden)

- no HIR→SIR lowering: the SIR passes and the verifier are library-only
- the conformance runner compiles to JS only; 12 backends are structural-check-only (no toolchain
  in CI)
- the diagnostic catalogue covers E10xx–E40xx; the newer families have no generated pages
- several diagnostic tables are not registered in `tools/check-diagnostic-style.mjs`
- the language subset is still small: no list literals, `match` rejected by the JS backend
  (E8902), `if let` payload patterns unsupported
- T-DIAG 160/320, T-CORPUS 489/1600, T-TARGETS 17/18 (only JS is green on the corpus)
