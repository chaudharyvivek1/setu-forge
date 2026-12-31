# Feature status — Phase 0 baseline

**Date:** 2026-12-30 · **Commit:** `802534f` (main)

Status vocabulary (from the upgrade prompt): `implemented` (wired into the user-facing workflow and
verified), `partial`, `library-only`, `planned`, `experimental`, `unsupported`.

Every row was checked against the code, not the plan.

| Area | Status | Evidence |
|---|---|---|
| Lexer → parser → CST → AST | implemented | `src/frontend/` 8,720 lines; parser 2,097; grammar in `grammar/`; round-trip tests |
| Name resolution, imports | implemented | `frontend/name-resolution.ts`, `import-resolver.ts`; `import "path" as name` end to end on js (PR #65) |
| Type checker | implemented | `src/typecheck/` 4,340 lines, E40xx diagnostics |
| Exhaustiveness check | implemented | wired into `setuc check` (A-01) |
| Ownership / borrow check | implemented | `src/ownership/` 1,207 lines, E60xx (wired A-06) |
| Concurrency check | implemented | `src/concurrency/` 922 lines, E60xx |
| Effect checking | implemented | `src/effects/` 1,537 lines, E50xx |
| Traits / impl-signature check | implemented | `src/traits/` 920 lines (PR #78) |
| Contracts (requires / ensures) | partial | `src/contracts/` 995 lines is a checker; the AST has no source syntax for contracts (recorded 2026-12-27) |
| HIR and SIR lowering | implemented | `src/hir/` 1,789, `src/sir/` 6,013, verifier in `sir/` |
| SIR passes | implemented | `sir --passes const-fold,cse,dce,drop,match-lower,escape,loop-opt,inline` |
| Backends (17 emitters) | partial | all 17 emit; feature coverage 0–12 of 12 probes (`BACKEND_CONFORMANCE.md`) |
| Runtime conformance | partial | corpus runner: js run, py run (needs python3), ts compile-only; toolchain check (`tools/check-backends.sh`, `backends.yml`): java, go, rust, cs, php, ruby, cpp, swift, lua, wasm, sql compile and run one fixture when the toolchain is present; kotlin, dart, zig have none |
| Diagnostics (text / json / sarif) | implemented | `setuc check --format text|json|sarif` |
| Diagnostic catalogue | partial | 495 pages: 310 generated from 40 tables + 185 plan-only marked not implemented |
| Formatter (`fmt`) | implemented | `setuc fmt --check|--write` |
| `explain`, `duplicates`, `sir` | implemented | in `USAGE` |
| Standard library (`std.*`) | partial | builtins only: `std.math` prelude, `.len()`; no `std.*` module source |
| LSP server | library-only | `src/lsp/server.ts` 1,319 lines, imported by nothing |
| Conformance corpus / runner | library-only | `src/conformance/` 1,929 lines; not a CLI command |
| Fuzzer (differential) | library-only | `src/fuzz/` 1,413 lines, has its own `cli.ts` not wired to `setuc` |
| Proofs / model checking / mutation | library-only | `proofs` 1,869, `modelcheck` 873, `mutation` 727 |
| Cost model | library-only | `src/costmodel/` 1,116 |
| Incremental engine | library-only | `src/incremental/` 1,224 |
| Module summary (agent-facing) | library-only | `src/summary/` 2,464 |
| Agent blocks (tools, budget, tasks) | partial | `src/agents/` 3,030 + `src/tasks/` 874 check and lower agent blocks; not reachable from `setuc` |
| Agent runtime (trace, handoff queue) | library-only | `src/runtime/` 4,362 |
| Long-task toolkit (ledger, checkpoint, gates, handoff, contextpack, replay, selfcheck, budget, assumptions, postmortem, dashboard) | library-only | ~17k lines; only `ledger` is a `setuc` command |
| Fleet registry, delegation, owner checks | library-only | `src/fleet/` 2,774 |
| Benchmark (40-turn, 200-step) | library-only | `src/benchmark/` 7,684 |
| Release checklist and artifact hashes | library-only | `src/release/` 464 + `tools/gen-release-artifacts.mjs` |
| Package manager / lockfile | planned | no manifest, no resolver |
| Project commands (`init`, `new`, `test`, `lint`, `doc`, `pkg`, `env`, `doctor`) | planned | absent from `USAGE` |
| VS Code extension | planned | `editors/` only has syntax files |
| Blood target | planned | upstream pre-alpha v0.0.27; see IMPLEMENTATION_REPORT §7 |
| New targets (C, Scala, Elixir, …) | planned | not started |

## Counts

- `src/` areas reachable from `src/cli.ts`: **18 of 52** (106 files).
- Library-only areas: **34**.
- Targets with an emitter: **17**. Targets with a runtime conformance run: **1** (js), plus py when
  `python3` is present, plus ts compile-only.
- Tests: **2,357** — 2,351 pass, 6 skipped (JDK-only Java runtime cases).
- Work packages in the ledger: **150 / 150 merged** (phases 0–5: 8, 24, 22, 44, 28, 24).
