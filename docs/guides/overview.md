# What Setu Forge is

**Type:** guide | **Owner:** [Vivek Chaudhary](../../ops/owner.json) | **Status:** overview of the compiler as it stands today

> The plain answer: what Setu is, the problem it solves, what `setuc` provides, what the language
> provides, the RagForge port that drove the latest fixes, and what is real today. Everything
> below was checked by building and running the compiler in this repository.

## What Setu Forge is

**Setu** is a programming language designed for **AI agents writing code**, and **`setuc`** is its
compiler — ~126k lines of TypeScript on Node 20, no runtime dependencies, MIT licensed. The
one-line pitch: **"One source. Eighteen targets. No silent mistakes."**

## The problem it solves

An AI agent that writes code today has three problems:

1. **It writes the same logic 3+ times** (JS, Python, Java…) and the copies drift.
2. **Its mistakes are silent** — a wrong type or an impossible branch only fails at run time, and
   the model never sees why.
3. **Context is expensive** — reading a 600-line file costs tokens on every turn.

Setu attacks all three: one typed source that can be emitted for many targets, a compiler that
reports a wrong program with a *code, cause and fix* per diagnostic, and a compiler-generated
**module summary** the model reads instead of the source.

## What the compiler (`setuc`) provides

| Feature | What it does | Evidence |
|---|---|---|
| **17 target backends** | one source → JavaScript, Python, TypeScript, Java, Go, Rust, C#, C++, Swift, Kotlin, WASM, SQL, PHP, Ruby, Lua, Dart, Zig | `src/backend/`; `setuc build --target` accepts all 17, 11 of them compiled and run in CI |
| **Pipeline with a real IR** | lexer → parser → CST → AST → name resolution → type check → effect check → HIR → **SIR (84 opcodes + verifier)** → optimisation passes → backend | `setuc sir examples/hello.setu --passes const-fold,cse,dce` |
| **288 diagnostic codes**, each with a code, a cause and a fix | `setuc check` exits 1 on any error diagnostic; an emission error stops `build`, an analysis diagnostic is printed beside the output | e.g. `E4026` assignment to an immutable `let`; 495 catalogue pages (310 from the compiler's record tables, 185 plan-only) |
| **Structured output for tools** | `check --format json` / `--format sarif` — machine-readable diagnostics for an agent loop | JSON with `schemaVersion`, `diagnostics[]`, `summary` |
| **`setuc explain`** | compact JSON description of a module (items, signatures, effects) | run it on `examples/hello.setu` |
| **`setuc duplicates`** | the duplicate-helper report: module-level functions with the same body or name shape | `setuc duplicates bootstrap/lexer.setu` (3 findings in 21 functions) |
| **Formatter, module summary, LSP, source maps, incremental build** | the tooling a language server / agent needs | `src/lsp`, `src/summary`, `src/sourcemap`, `src/incremental` |
| **Verification machinery** | conformance corpus, differential fuzzing, mutation testing, proofs, model checking, cost model | `src/conformance`, `src/fuzz`, `src/mutation`, `src/proofs`, `src/modelcheck`, `src/costmodel` |
| **Long-task tooling** | ledger, checkpoint/resume, gates, assumption log, budgets, handoff, self-check | `setuc ledger add/verify/status`; `src/ledger`, `src/checkpoint`, `src/gates` |

## What the language provides

From the language reference and what runs:

- `let` / `let mut`, functions, recursion, generics, closures, `for` / `while` / `break` / `continue`
- `struct`, `enum`, `match` (exhaustiveness checked), `Option` / `Result` with `.unwrap()`, `.unwrapOr()`
- list literals, indexing and `.len()`; the bitwise operators `&` `|` `^` `<<` `>>` `>>>`; the
  `std.math` prelude (`abs`, `min`, `max`, `floor`, `ceil`, `round`, `sqrt`, `ln`, `cos`, `sin`)
- `try` / `throw` / `catch`, `defer`
- **effects** (`effect[...]`, `effect Name { … }`, `handle … with`) — a function's side effects are
  in its type
- contracts, `task` blocks, `agent` blocks (tools, budget, typed entry points)
- multi-file modules with `import "path" as name` (the JavaScript target emits one file per module; other targets emit the entry module only)
- a grammar file (`grammar/setu.ebnf`) the parser, formatter and highlighting are generated from

Real code from [`examples/hello.setu`](../../examples/hello.setu):

```setu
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
  for x in xs { acc += x }
  return acc
}

print(describe(Colour.Green)) // green
print(total([1, 2, 3, 4])) // 10
```

## Real-world example: the RagForge → Setu port

The **RagForge → Setu port** (`RagForge` branch `setu/convert-core`, `setu/math.setu`): a
hand-written Setu translation of RagForge's `src/math.ts` — dot product, L2 distance,
normalisation, a bounded `TopK` heap, MMR selection, `mulberry32` PRNG, Gaussian noise, int8
quantisation, bit packing, Hamming distance. 17 exports, ~500 lines of Setu, compiled by
`setuc build --target js` and run in Node:

- **39/39 values match the TypeScript original** (`setu/tools/diff.mjs`)
- benchmark after the compiler fixes: **geometric mean 2.33×** the TS original — `gaussian`
  0.61× (faster than TS), `mulberry32` ~1–4×, `pack_bits` 1.30×
- the port is what found and drove the compiler fixes: struct constructors type-check, `.len()`,
  bitwise operators `& | ^ << >> >>>`, the `std.math` prelude (`sqrt, ln, cos, floor, round, abs,
  min, max`)

That is the concrete "why this repo": a real numeric kernel, written in Setu, compiled to JS,
verified against the original — and it exposed four compiler gaps that are now fixed (see
[`ops/runs/fix-setu-port-findings.md`](../../ops/runs/fix-setu-port-findings.md)).

## Honest status — what is real today

- **Tests:** 2,613 (2,603 pass, 10 skipped); the gate is `bash tools/verify.sh`.
- **Works today:** the conformance corpus runs on the JavaScript and Python targets (both
  200/200; TypeScript is compile-only on Node 20); the core language above compiles and runs.
  Eleven backends — java, go, rust, cs, php, ruby, cpp, swift, lua, wasm, sql — are compiled and
  run by CI on every push.
- **Specified but not implemented yet:** the standard library (63 modules — no `fs`, `http`, JSON); the `std.math` prelude functions are built in (`abs`, `min`, `max` on int or float; `floor`, `ceil`, `round`, `sqrt`, `ln`, `cos`, `sin` on float);
  the other 3 backends (kotlin, dart, zig) are structural-check-only. `impl` methods and `agent` blocks emit on the
  JavaScript target (a method on the struct prototype; an agent as a module-level descriptor).
- **Token benchmark:** five measured numbers against the plan's 55% claim, one for each of its five
  token-economy mechanisms. The module summary saves **43.6%** (4,442 → 2,506 tokens on 3 one-shot
  tasks) and the 40-turn agent task saves **78.6%** (17,382 → 3,719 tokens, against a baseline
  that rewrites whole files). The structured diagnostics are a negative measurement: over the 204
  failing programs of the error corpus that report a diagnostic, the `setuc check --format json`
  document costs **91.3%** more tokens than the text render. The pack hash cache is measured on
  the 40 model calls of that task: 4 of them repeat a context pack hash (**10.0%**, against the
  plan's 30%) and the repeats save 19.2% of the pack tokens — 714 of 3,719 — under the plan's
  rule that a repeated hash costs nothing. The compact grammar is measured against the grammar
  reference: the compact summary of `grammar/setu.ebnf` is **52.5%** fewer tokens (2,479 → 1,178).
  Four of the five mechanisms are measured outright and the deterministic diff in part; none of
  the five numbers is the claim's own measurement. A sixth measurement is on a real program:
  the module summary of `bootstrap/lexer.setu` (632 lines) saves **62.8%** (3,421 → 1,271
  tokens), above the claim. See [the v2 report](../benchmark/token-benchmark-v2.md),
  [v1](../benchmark/token-benchmark-v1.md) and
  [the real-program page](../benchmark/token-benchmark-real-program.md).
- **Known gaps** listed in the [README](../../README.md): 3 backends structural-only, 185 plan
  codes with a page marked not implemented, the standard library missing, and the token
  benchmark's five mechanisms measured separately rather than as the one 40-turn task of the
  plan's claim.

## Why someone would download / use it

- **You're building an AI agent that writes code:** structured diagnostics (code/cause/fix,
  JSON/SARIF), a module summary to cut tokens, deterministic diffs, a ledger/checkpoint for long
  tasks, agent and task blocks in the language itself.
- **You want one source for many targets:** 17 backends, one typed source, a verifier on the IR.
- **You want a compiler that says no:** effects, exhaustiveness, contracts, ownership/concurrency
  checks, 288 codes with fixes.
- **You're researching language design for agents:** the plan (2,250 linked pages), the
  diagnostics catalogue, the token benchmark and the work-package ledger are all in the repo.

Repo: `github.com/chaudharyvivek1/setu-forge` · docs site
`chaudharyvivek1.github.io/setu-forge/` · MIT © Vivek Chaudhary.
