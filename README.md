# Setu Forge

[![ci](https://github.com/chaudharyvivek1/setu-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/chaudharyvivek1/setu-forge/actions/workflows/ci.yml)
[![tests](https://img.shields.io/badge/tests-2%2C603%20passing-brightgreen)](https://github.com/chaudharyvivek1/setu-forge/actions/workflows/ci.yml)
[![node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](package.json)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![work packages](https://img.shields.io/badge/work%20packages-190%2F190%20merged-blueviolet)](ops/ledger.json)
[![docs](https://img.shields.io/badge/docs-2%2C250%20plan%20pages%20%2B%20catalogue-informational)](docs/README.md)

**Setu** is a programming language for AI agents, and **`setuc`** is its compiler: one typed
source, **17 targets**, and no silent mistakes.

> One typed source. 17 targets. No silent mistakes.

**Website:** <https://chaudharyvivek1.github.io/setu-forge/> — [Learn Setu](https://chaudharyvivek1.github.io/setu-forge/learn.html), [Documentation](https://chaudharyvivek1.github.io/setu-forge/docs.html), [Targets](https://chaudharyvivek1.github.io/setu-forge/languages.html), [Packages](https://chaudharyvivek1.github.io/setu-forge/packages.html), [Updates](https://chaudharyvivek1.github.io/setu-forge/updates.html)

## Status

| | |
|---|---|
| Work packages | **190 / 190 merged** — phases 0–5, plus the 40 packages of roadmap phases 4–5 (memory and IO, concurrency) |
| Tests | **2,613** (2,603 pass, 10 skipped — the JDK-only Java runtime cases) |
| Gate | `bash tools/verify.sh` — typecheck, build, tests, docs, determinism — **green on `main`** |
| Compiler | ~126k lines of TypeScript, Node 20, no runtime dependency |
| Backends | **17** emitters under `src/backend/` |
| Diagnostics | **495** catalogue pages — 310 generated from 40 record tables, 185 plan-only pages marked not implemented; 288 codes |

The ledger is the source of truth: `python3 tools/ledger.py status`. The closing report is
[`ops/runs/final-report.md`](ops/runs/final-report.md); the gap-closure reports are the
`ops/runs/gap-closure-*.md` files.

## What works today

```setu
module hello

enum Colour { Red, Green, Blue }

fn describe(c: Colour) -> string {
  return match c {
    Colour.Red => "red"
    Colour.Green => "green"
    Colour.Blue => "blue"
  }
}

fn total(xs: list[int]) -> int {
  let mut acc = 0
  for x in xs {
    acc += x
  }
  return acc
}

print(describe(Colour.Green))   // green
print(total([1, 2, 3, 4]))      // 10
print([1, 2, 3])                // [1, 2, 3]
```

That file is [`examples/hello.setu`](examples/hello.setu) — run it with
`node dist/src/cli.js run examples/hello.setu`.

The front end and the JavaScript backend cover the core language: `let` / `let mut`, `if` /
`else`, `while`, `for`, `break` / `continue`, functions, recursion, `struct` (with `Point(1, 2)`
constructors), `enum`, `match`, list literals, indexing and `.len()`, the bitwise operators
`&` `|` `^` `<<` `>>` `>>>`, the `std.math` prelude (`abs`, `min`, `max`, `floor`, `ceil`,
`round`, `sqrt`, `ln`, `cos`, `sin`), `Option` / `Result`, `try` / `throw` / `defer`, closures,
pipes, `effect` declarations, `task` and `agent` blocks, and multi-file programs
(`import "math" as m` — the JavaScript target emits one file per module). `setuc check` also runs the
**exhaustiveness** (E4031), **ownership** (E60xx), **concurrency** (E61xx) and **trait impl**
(E30xx) checkers.
Diagnostics carry a code, a cause and a fix;
`E4026` for instance rejects an assignment to an immutable `let` at compile time instead of
letting it crash at run time.

`setuc conformance <corpus-directory>` runs the conformance corpus on the targets the runner
registers (js and py run, ts is compile-only) and prints, per target, how many cases ran, passed,
failed and were skipped, with the skip reason.

`setuc targets` prints what each of the 17 build targets can do today — its conformance level
(`runtime-verified`, `compile-only`, `toolchain-checked` or `structural-only`), the toolchain that
runs its output and the known limit; `--format json` prints the same as a versioned document (`schemaVersion: 1`).

What is *not* there yet is written down, not hidden: see **Known gaps** below.

## The compiler

```
 source .setu
    lexer → parser → CST → AST → name resolution → type check → effect check → HIR
    HIR → SIR (84 opcodes, textual form, verifier) → optimisation passes
    SIR/HIR → backends: JavaScript · Python · TypeScript · Java · Go · Rust · C# · C++ ·
                        Swift · Kotlin · WASM · SQL · PHP · Ruby · Lua · Dart · Zig
```

Modules marked **library** are tested and real, but no `setuc` command calls them yet — they
are a library you import, not part of the compiler pipeline.

| Area | Module |
|---|---|
| frontend | `src/frontend/` — lexer, parser, CST, AST, name resolution, import resolver, formatter |
| types | `src/types/`, `src/typecheck/`, `src/exhaustiveness/`, `src/traits/`, `src/option-result/` **library** |
| effects, contracts | `src/effects/`, `src/contracts/` **library** |
| middle end | `src/hir/`, `src/sir/` (incl. `lower.ts` — HIR to SIR), `src/mono/` **library**, `src/closures/` **library**, `src/passes/` |
| backends | `src/backend/` — 17 emitters, each with its own diagnostics and runtime shim |
| checks | `src/ownership/` (borrow), `src/concurrency/` (lock order, send rules), `src/duplicates/` (the `setuc duplicates` command) |
| agent language | `src/agents/` (blocks, tools, prompts, LLM calls — the JS backend emits an `agent` block as a descriptor), `src/tasks/` **library**, `src/async/` **library**, `src/handlers/` **library** |
| agent runtime | `src/runtime/` (scheduler, handoff queue, trace, policy, memory store), `process/contextpack/`, `process/replay/`, `process/postmortem/` — all **library**: no CLI command runs an agent, and nothing executes a tool from a model response |
| long-task tooling | `process/ledger/` (the `setuc ledger` command), `process/checkpoint/` **library**, `process/gates/` **library**, `process/assumptions/` **library**, `src/constraints/` **library**, `src/atomic/` **library**, `process/budget/` **library**, `process/handoff/` **library**, `process/selfcheck/` **library** |
| fleet | `process/fleet/` — registry from the plan documents, delegation tree, budgets, owner check, handoff validation, duplicate-work detector **library** |
| verification | `src/conformance/`, `src/fuzz/` (differential), `src/mutation/`, `src/proofs/`, `src/modelcheck/`, `src/costmodel/`, `process/benchmark/` **library** |
| support | `src/diagnostics/`, `src/sourcemap/` **library**, `process/summary/` **library**, `src/incremental/` **library**, `src/build/` **library**, `src/lsp/` **library**, `src/migrate/` **library**, `process/release/` **library** |
| CLI | `src/cli.ts` — `setuc check`, `build`, `run`, `explain`, `duplicates`, `fmt`, `sir`, `ledger`, `targets`, `conformance` |


## Install and run

```bash
npm install
npm run build
node dist/src/cli.js --version

node dist/src/cli.js check examples/hello.setu          # diagnostics: text, json or sarif
node dist/src/cli.js build examples/hello.setu --target js
node dist/src/cli.js run examples/hello.setu            # build the JavaScript and run it
node dist/src/cli.js sir examples/hello.setu            # HIR → SIR, with --passes const-fold,cse,dce
```

`npm install -g .` puts `setuc` on your PATH.

The gate, which is what CI runs:

```bash
bash tools/verify.sh             # typecheck, build, tests, docs, determinism — ~3 min
python3 tools/ledger.py status   # where the project is
```

## Documentation

| Where | What is in it |
|---|---|
| [`docs/setu-plan/`](docs/setu-plan/INDEX.md) | the plan — **2,250 linked pages**: language, compiler, stdlib, backends, agents, verification, engineering, testing, process, research, long-task reliability. Read-only: it is the specification. |
| [`docs/Setu_Master_Plan.pdf`](docs/Setu_Master_Plan.pdf) | the 25-page master plan (v0.2) |
| [`docs/diagnostics/`](docs/diagnostics/README.md) | **495 catalogue pages**: 310 generated from the compiler's 40 record tables (E10xx–E40xx, E50xx, E60xx, E88xx, E89xx, E9xxx, W10xx) and 185 pages for plan codes the compiler does not implement yet (marked so); the message style guide, `messages.md` (288 codes · 296 records · 40 tables) and the per-family guide |
| [`docs/guides/`](docs/guides/README.md) | **what Setu Forge is**, pitfalls by construct, stdlib effects, the migration guide, the recovery runbook |
| [`docs/teaching/`](docs/teaching/README.md) | 200 runnable examples for model prompts |
| [`docs/backends/`](docs/backends/feature-matrix.md) | the generated backend feature matrix |
| [`docs/compare/`](docs/compare/index.md) | **Setu beside other languages**: 32 language pages, 10 domain pages, 10 compiler pages, 5 integration pages and the evidence ledger — how each language runs, its security model, its ecosystem, and what Setu emits for it at what evidence level |
| [`docs/benchmark/`](docs/benchmark/README.md) | the token benchmark reports (v1: the module summary; v2: the 40-turn agent task, the structured diagnostics, the pack hash cache and the compact grammar beside it) |
| [`docs/fleet/`](docs/fleet/README.md) | fleet agent metrics from a recorded trace |
| [`docs/README.md`](docs/README.md) | the index of all of the above, and what each check verifies |

## Repository map

| Path | What it is |
|---|---|
| [`src/`](src/) | the `setuc` compiler in TypeScript (Node 20) |
| [`tests/`](tests/) | the test suite and fixtures (corpus, SIR, per-backend, …) |
| [`examples/`](examples/hello.setu) | small runnable Setu programs |
| [`bootstrap/`](bootstrap/README.md) | a lexer written in Setu — the first self-hosted stage |
| [`agents/`](agents/README.md) | the fleet registry (1,017 sub-agents, generated from the plan) and the 7 cycle roles |
| [`ops/`](ops/) | the work-package ledger, targets, cycle runbook, per-round and gap-closure reports |
| [`audit/`](audit/README.md) | the repository audit from the AI-first upgrade pack (P01): repository map, capability matrix, claims ledger, test inventory, architecture findings, risk register, priority backlog |
| [`tools/`](tools/) | registry generator, ledger, doc checks, the verification gate, catalogue generators |
| [`grammar/`](grammar/setu.ebnf) | the grammar file the parser and formatter are generated from |
| [`.github/`](.github/) | CI, release and Pages workflows, issue and pull-request templates |

## Known gaps

Recorded in [`ops/runs/final-report.md`](ops/runs/final-report.md) and the gap-closure reports:

- 11 of the 17 backends are compiled and run in CI (java, go, rust, cs, php, ruby, cpp, swift,
  lua, wasm, sql) — three probe programs each since audit backlog A-08, their stdout compared
  with the JavaScript backend's run of the same program; the other 3 (kotlin, dart, zig) need a
  toolchain the runner image does not carry and stay structural-check-only. The conformance corpus runs on JavaScript and Python
  (both 200/200); TypeScript is compile-only.
- the standard library is specified in the plan (63 modules) and not implemented; only the
  `std.math` prelude functions are built in — `abs`, `min` and `max` on an int or a float,
  `floor`, `ceil`, `round`, `sqrt`, `ln`, `cos` and `sin` on a float.
- every plan code has a catalogue page now, but 185 of them are marked **not implemented**.
- the token benchmark measures five numbers against the plan's 55 % claim, one for each of the
  plan's five token-economy mechanisms: **43.6 %** for the module summary on 3 one-shot tasks,
  **78.6 %** for the 40-turn agent task (17,382 → 3,719 tokens, its baseline rewriting whole
  files), a negative one for the structured diagnostics — on the 204 failing programs of the
  error corpus that report a diagnostic, the `setuc check --format json` document costs
  **91.3 %** more tokens than the text render — **10.0 %** of the 40 model calls of that task
  repeating a context pack hash (4 of 40, saving 19.2 % of the pack tokens: 714 of 3,719) for
  the pack hash cache, and **52.5 %** for the compact grammar (2,479 → 1,178 tokens). The claim
  is about a 40-turn task that writes three targets by hand, which none of the five measurements
  reproduces. A sixth, on a real program — the module summary of
  `bootstrap/lexer.setu` (632 lines) — saves **62.8 %**, above the claim; see
  [`docs/benchmark/token-benchmark-real-program.md`](docs/benchmark/token-benchmark-real-program.md). See [`docs/benchmark/`](docs/benchmark/README.md). The 200-step long-task benchmark
  is in `process/benchmark/`.

## How the project moves

- **The ledger** (`ops/ledger.json`) lists all 150 work packages and their status. A package
  moves `pending → briefed → implemented → verified → reviewed → merged`.
- **One work package, one branch, one gate.** Nothing merges unless `bash tools/verify.sh`
  exits 0 on the branch and again after the merge on `main`.
- **The plan is the spec.** `docs/setu-plan/**` is never edited to make a check pass.
- **Commits** are conventional, authored as the owner (`ops/owner.json`), with the work
  package id in the footer: `feat(frontend): lexer` + `WP: WP-002`.

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md). Issues and pull requests have templates in
`.github/`. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md); report security issues as
described in [`SECURITY.md`](SECURITY.md).

## Licence

[MIT](LICENSE) © Vivek Chaudhary.
