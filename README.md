# Setu Forge

**Docs site:** <https://chaudharyvivek1.github.io/setu-forge/> — every markdown file in this repository, rendered as a website (`docs/`).

The Setu language and the `setuc` compiler, built from the master plan:

> One source. Eighteen targets. No silent mistakes.
> A compiler, a standard library, a runtime for agent code, and a documentation set of
> 2,210 linked pages.

**Status:** **all six phases complete — 150 of 150 work packages merged.**
2,041 tests, `bash tools/verify.sh` green on `main`. The ledger is the source of truth:
`python3 tools/ledger.py status`; the closing report is `ops/runs/final-report.md`.

## What is in this repository

| Path | What it is |
|---|---|
| [`docs/setu-plan/`](docs/setu-plan/INDEX.md) | the plan: 2,210 linked pages — language, compiler, stdlib, backends, agents, verification, engineering, testing, process, research, long-task reliability |
| [`docs/Setu_Master_Plan.pdf`](docs/Setu_Master_Plan.pdf) | the 25-page master plan (v0.2, 24 December 2026) |
| [`docs/diagnostics/`](docs/diagnostics/) | the generated diagnostic catalogue (E10xx–E40xx), the message style guide and the per-family guide |
| [`docs/guides/`](docs/guides/README.md) | the how-to guides: pitfalls by construct, stdlib effects, the recovery runbook |
| [`docs/backends/`](docs/backends/feature-matrix.md) | the backend feature matrix (12 features × 5 backends, generated) |
| [`docs/benchmark/`](docs/benchmark/) | the token benchmark report (v1) |
| [`src/`](src/) | the `setuc` compiler in TypeScript (Node 20) |
| [`tests/`](tests/) | the test suite and the fixtures (corpus, SIR, backend, …) |
| [`agents/`](agents/README.md) | the fleet registry (1,017 sub-agents, generated from the plan) and the 7 cycle roles |
| [`ops/`](ops/) | the work-package ledger (150 packages), targets, cycle runbook, per-round reports |
| [`tools/`](tools/) | registry generator, ledger, doc check, verification gate, catalogue generators |
| [`grammar/`](grammar/setu.ebnf) | the grammar file the parser and formatter are generated from |

## The compiler

```
 source .setu
    lexer → parser → CST → AST → name resolution → type check → effect check → HIR
    HIR → SIR (84 opcodes, textual form, verifier) → optimisation passes
    SIR/HIR → backends: JavaScript, Python, TypeScript, Java, Go
```

| Area | Module |
|---|---|
| frontend | `src/frontend/` — lexer, parser, CST, AST, name resolution, import resolver, formatter |
| types | `src/types/`, `src/typecheck/`, `src/exhaustiveness/`, `src/traits/`, `src/option-result/` |
| effects, contracts | `src/effects/`, `src/contracts/` |
| middle end | `src/hir/`, `src/sir/`, `src/mono/`, `src/closures/`, `src/passes/` |
| backends | `src/backend/{js,py,ts,java,go}/` |
| checks | `src/ownership/` (borrow), `src/concurrency/` (lock order, send rules), `src/exhaustiveness/`, `src/traits/`, `src/option-result/`, `src/duplicates/` |
| agent language | `src/agents/` (blocks, tools, prompts, LLM calls), `src/tasks/` (task and pipeline lowering), `src/async/` (state machines), `src/handlers/` (effect handlers) |
| agent runtime | `src/runtime/` (scheduler, handoff queue, trace, policy, memory store, trace rewriting), `src/contextpack/` (pack, budget), `src/replay/` (harness, checkpoint replay), `src/postmortem/` |
| long-task tooling | `src/ledger/`, `src/checkpoint/`, `src/gates/`, `src/assumptions/`, `src/constraints/`, `src/atomic/`, `src/budget/`, `src/handoff/`, `src/selfcheck/` |
| fleet | `src/fleet/` — registry from the plan documents, delegation tree, budgets, owner check, handoff validation, duplicate-work detector |
| support | `src/diagnostics/`, `src/sourcemap/`, `src/summary/`, `src/incremental/`, `src/build/`, `src/conformance/`, `src/benchmark/`, `src/lsp/` |
| CLI | `src/cli.ts` — `setuc check`, `build`, `run`, `explain`, `fmt`, `ledger` |

## Install

```bash
npm install -g setuc     # the `setuc` compiler on your PATH
setuc --version
```

Or run it without installing: `npx setuc --help`.

## Quick start

```bash
npm install
bash tools/verify.sh            # the gate: typecheck, build, tests, docs, determinism
python3 tools/ledger.py status  # where the project is
node dist/src/cli.js --version
node dist/src/cli.js check examples/hello.setu
```

`setuc check` runs lex → parse → lower → name resolution → type check → effects and prints
diagnostics as text, JSON or SARIF (`--format json|sarif`). `setuc build --target js,py,ts`
emits a target; `setuc run` builds and runs the JavaScript; `setuc explain` prints a compact
module description; `setuc fmt` formats.

## How the project moves

- **The ledger** (`ops/ledger.json`) lists all 150 work packages and their status. A package
  moves `pending → briefed → implemented → verified → reviewed → merged` (or `needs-fix`,
  `blocked`).
- **One work package, one branch, one gate.** Nothing merges unless `bash tools/verify.sh`
  exits 0 on the branch and again after the merge on `main`.
- **The plan is the spec.** `docs/setu-plan/**` is never edited to make a check pass.
- **Commits** are conventional, authored as the owner (`ops/owner.json`), with the work
  package id in the footer: `feat(frontend): lexer` + `WP: WP-002`.
- The scheduled lanes that run the same pipeline automatically are described in
  [`ops/CYCLE.md`](ops/CYCLE.md).

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md). Issues and pull requests have templates in
`.github/`. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md); report security issues
as described in [`SECURITY.md`](SECURITY.md).

## Licence

[MIT](LICENSE) © Vivek Chaudhary.
