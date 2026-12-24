# Compiler passes: one page per pass

**Folder:** `02-compiler/passes` | **Documents:** 42

| Document | Title | Summary |
|---|---|---|
| [Source loader](source-loader.md) | Source loader | Reads files, resolves module paths, detects cycles in the import graph. |
| [Lexer](lexer.md) | Lexer | Turns source text into tokens with byte offsets and trivia attached. |
| [Parser](parser.md) | Parser | Builds a lossless syntax tree that keeps every token, so the formatter can round-trip. |
| [CST to AST lowering](cst-to-ast.md) | CST to AST lowering | Drops trivia and turns the concrete tree into a typed abstract syntax tree. |
| [Import resolver](import-resolver.md) | Import resolver | Links every import to a module id and builds the package's item table. |
| [Name resolution](name-resolution.md) | Name resolution | Binds every identifier to a symbol id and reports shadowing and ambiguity. |
| [Macro expander](macro-expander.md) | Macro expander | Expands macros and derive attributes with hygiene renaming. |
| [Attribute checker](attribute-checker.md) | Attribute checker | Validates that attributes are known, placed correctly and not contradictory. |
| [Constant evaluator](const-evaluator.md) | Constant evaluator | Evaluates const and comptime expressions with a step limit. |
| [Type checker](type-checker.md) | Type checker | Infers local types, checks calls, and builds the typed high-level IR. |
| [Exhaustiveness checker](exhaustiveness-checker.md) | Exhaustiveness checker | Proves every match covers all cases and reports the missing patterns. |
| [Ownership and borrow checker](borrow-checker.md) | Ownership and borrow checker | Checks that references do not outlive their owners and that mutation is exclusive. |
| [Effect checker](effect-checker.md) | Effect checker | Computes the effect set of every function and verifies declared effects. |
| [Capability checker](capability-checker.md) | Capability checker | Compares the program's effects with the manifest capabilities. |
| [Contract checker](contract-checker.md) | Contract checker | Turns requires/ensures into proof obligations and discharges what it can. |
| [Pattern matrix builder](pattern-matrix-builder.md) | Pattern matrix builder | Builds the pattern matrix used by exhaustiveness and match lowering. |
| [HIR to SIR lowering](hir-to-sir.md) | HIR to SIR lowering | Lowers typed HIR to the typed, target-neutral Setu IR. |
| [SIR verifier](sir-verifier.md) | SIR verifier | Checks the IR invariants: types, block terminators, dominance, effect tags. |
| [Monomorphiser](monomorphiser.md) | Monomorphiser | Instantiates generic functions and types for each concrete type argument. |
| [Closure converter](closure-converter.md) | Closure converter | Turns closures into functions plus an environment record. |
| [Drop and defer inserter](drop-inserter.md) | Drop and defer inserter | Inserts destructor and defer calls at every scope exit, including error paths. |
| [Async lowering](async-lowering.md) | Async lowering | Converts async functions into state machines with resume points. |
| [Effect handler lowering](effect-lowering.md) | Effect handler lowering | Resolves each effect operation to the innermost installed handler. |
| [Match lowering](match-lowering.md) | Match lowering | Compiles match expressions into decision trees over tag tests and field reads. |
| [Inliner](inline-pass.md) | Inliner | Inlines @inline functions and small functions below a size threshold. |
| [Constant folding](const-fold.md) | Constant folding | Folds constant expressions and propagates const values through locals. |
| [Common subexpression elimination](cse.md) | Common subexpression elimination | Eliminates repeated pure expressions within a block. |
| [Dead code elimination](dce.md) | Dead code elimination | Removes unreachable blocks and unused pure bindings. |
| [Escape analysis](escape-analysis.md) | Escape analysis | Finds values that do not escape and allocates them on the stack. |
| [Loop optimiser](loop-optimiser.md) | Loop optimiser | Hoists invariants and turns @tailcall recursion into loops. |
| [SIR to backend IR](sir-to-backend-ir.md) | SIR to backend IR | Lowers each SIR instruction to the target's IR or AST node set. |
| [Type erasure and monomorphisation per target](type-erasure.md) | Type erasure and monomorphisation per target | Applies the target's type strategy: erasure for JS, reification for Java, generics for Go. |
| [Name mangler](name-mangler.md) | Name mangler | Produces collision-free names per target and honours @rename. |
| [Import rewriter](import-rewriter.md) | Import rewriter | Maps Setu modules to the target's module system and emits the import list. |
| [Runtime shim selector](runtime-shim-selector.md) | Runtime shim selector | Chooses the runtime shim files needed by the features actually used. |
| [Code emitter](code-emitter.md) | Code emitter | Emits formatted source for the target with source-map annotations. |
| [Source map writer](source-map-writer.md) | Source map writer | Writes the mapping from generated positions back to Setu positions. |
| [Output formatter check](formatter-check.md) | Output formatter check | Re-parses the generated source with the target's own parser or formatter to confirm validity. |
| [Linker](linker.md) | Linker | Builds the module link order and the shim inclusion list for the target. |
| [Diagnostic renderer](diagnostic-renderer.md) | Diagnostic renderer | Renders diagnostics as human text, JSON for tools, or SARIF for CI. |
| [Incremental engine](incremental-engine.md) | Incremental engine | Decides what to re-run after an edit using the query graph and content hashes. |
| [Conformance runner](conformance-runner.md) | Conformance runner | Runs the shared test corpus against every backend and diffs the results. |

---

[Back to the master index](../../INDEX.md)
