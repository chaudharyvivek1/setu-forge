# Research notes

**Folder:** `10-research` | **Documents:** 30

| Document | Title | Summary |
|---|---|---|
| [Multi-target compilers: prior art](multi-target-compilers.md) | Multi-target compilers: prior art | Haxe, Kotlin Multiplatform, GraalVM and TypeScript: what each shares and what it gives up. |
| [Token economics of code generation](token-economics.md) | Token economics of code generation | Measured token counts per line for six languages and the ratio to Setu. |
| [Diagnostic design for machine readers](diagnostic-design.md) | Diagnostic design for machine readers | What makes an error message actionable for a model: code, cause, fix, example. |
| [Context compression for codebases](context-compression.md) | Context compression for codebases | Summaries, AST digests and retrieval: three approaches and their measured savings. |
| [Agent handoff protocols](agent-protocols.md) | Agent handoff protocols | MCP, A2A and the simpler typed-payload alternative. |
| [Effect systems in practice](effect-systems.md) | Effect systems in practice | Koka, Eff and algebraic effects in Rust libraries; what transfers to a practical language. |
| [Lightweight ownership checking](borrow-checking-light.md) | Lightweight ownership checking | Ownership without named lifetimes: the rules and the cases they reject. |
| [IR design trade-offs](ir-design.md) | IR design trade-offs | Typed SSA versus tree IR for a multi-target compiler. |
| [Structured concurrency](structured-concurrency.md) | Structured concurrency | Task groups in Kotlin, Java and Swift, and the cancellation rules they share. |
| [The WebAssembly component model](wasm-component-model.md) | The WebAssembly component model | How a WASI target could carry the Setu runtime. |
| [Source maps across languages](source-maps.md) | Source maps across languages | The source map format and how to rewrite a Python traceback. |
| [The cost of verification](verification-cost.md) | The cost of verification | What a proof obligation costs per function and when to skip it. |
| [Evaluating LLM code output](llm-code-evals.md) | Evaluating LLM code output | How to score a generated program: compile, test, property, review. |
| [Schema-typed model calls](schema-validation.md) | Schema-typed model calls | Structured output, repair loops and the failure modes of each. |
| [Differential testing of compilers](differential-testing.md) | Differential testing of compilers | Random program generation and the oracle problem. |
| [Mutation testing a type checker](mutation-testing.md) | Mutation testing a type checker | What faults to inject and what the score means. |
| [Incremental compilation techniques](incremental-compilation.md) | Incremental compilation techniques | Query graphs, early cutoff and content hashing. |
| [Memory models across targets](garbage-collection-mapping.md) | Memory models across targets | GC, ARC and ownership: one source, three memory models. |
| [Portable standard libraries](stdlib-portability.md) | Portable standard libraries | How Haxe and Kotlin design a library that works on many targets. |
| [Error message research](error-message-research.md) | Error message research | What studies say about fix-first messages and example-driven errors. |
| [Tokenizers and code](llm-tokenizers-code.md) | Tokenizers and code | Why punctuation-heavy syntax costs more tokens and how to design for it. |
| [Numeric type mapping](numeric-types.md) | Numeric type mapping | int64, double and decimal across six targets, and where precision is lost. |
| [Async models compared](async-mapping.md) | Async models compared | Promises, asyncio, virtual threads, goroutines: the common subset. |
| [Package resolution](package-resolution.md) | Package resolution | PubGrub and the version solving algorithm. |
| [Formatter design](formatter-design.md) | Formatter design | Wadler-style pretty printing and round-trip guarantees. |
| [LSP for agents](lsp-for-agents.md) | LSP for agents | Which LSP features an agent actually uses and which are noise. |
| [Grammar in a model prompt](grammar-prompting.md) | Grammar in a model prompt | How many tokens a compact EBNF costs and whether it helps. |
| [Replay debugging](replay-debugging.md) | Replay debugging | Recording effects to replay a failing run. |
| [Compiler cost models](cost-models.md) | Compiler cost models | Estimating runtime cost per construct and reporting it in diagnostics. |
| [Open questions](open-questions.md) | Open questions | The ten questions this plan does not answer yet, with the owner of each. |

---

[Back to the master index](../INDEX.md)
