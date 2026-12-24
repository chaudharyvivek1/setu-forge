# Sub-agent fleet

**Folder:** `05-agents` | **Documents:** 1017

| Document | Title | Summary |
|---|---|---|
| [Lexer agent](lexer-agent.md) | Lexer agent | Owns the token set, the lexer and its error codes E10xx. |
| [Parser agent](parser-agent.md) | Parser agent | Owns the grammar file, the parser and the CST, and keeps the formatter round-trip green. |
| [CST to AST agent](cst-lowering-agent.md) | CST to AST agent | Lowers the lossless CST to the typed AST and owns the node constructors. |
| [Macro and derive agent](macro-agent.md) | Macro and derive agent | Owns macro expansion, hygiene and every derive implementation. |
| [Name resolution agent](name-resolution-agent.md) | Name resolution agent | Owns symbol ids, scopes, visibility and the E30xx diagnostics. |
| [Type checker agent](type-checker-agent.md) | Type checker agent | Owns inference, unification, bounds and the E40xx diagnostics. |
| [Exhaustiveness agent](exhaustiveness-agent.md) | Exhaustiveness agent | Owns the pattern matrix and the proof that every match is total. |
| [Ownership and borrow agent](borrow-agent.md) | Ownership and borrow agent | Owns move, borrow and lifetime rules and the E60xx diagnostics. |
| [Effect checker agent](effect-agent.md) | Effect checker agent | Owns effect inference, effect sets and the capability check. |
| [Contract checker agent](contract-agent.md) | Contract checker agent | Owns requires and ensures, proof obligations and their discharge. |
| [HIR to SIR lowering agent](hir-lowering-agent.md) | HIR to SIR lowering agent | Owns the lowering of every HIR node to SIR and the lowering test suite. |
| [SIR verifier agent](sir-verifier-agent.md) | SIR verifier agent | Owns the IR invariant checks that catch compiler bugs before a backend sees them. |
| [Monomorphiser agent](monomorphiser-agent.md) | Monomorphiser agent | Owns generic instantiation, its cache and its termination bound. |
| [Closure conversion agent](closure-agent.md) | Closure conversion agent | Owns environment records and the escaping-capture rules. |
| [Drop and defer agent](drop-agent.md) | Drop and defer agent | Owns destructor placement on every exit path, including error paths. |
| [Async lowering agent](async-agent.md) | Async lowering agent | Owns the state machine lowering for async functions and await points. |
| [Effect lowering agent](effect-lowering-agent.md) | Effect lowering agent | Owns handler resolution and the effect operation call sequence. |
| [Match lowering agent](match-lowering-agent.md) | Match lowering agent | Owns the decision tree built from the pattern matrix. |
| [Inliner agent](inliner-agent.md) | Inliner agent | Owns inlining thresholds, the inline budget and the refusal report. |
| [Constant folding agent](const-fold-agent.md) | Constant folding agent | Owns folding, propagation and comptime evaluation limits. |
| [CSE agent](cse-agent.md) | CSE agent | Owns common subexpression elimination and the purity facts it relies on. |
| [Dead code agent](dce-agent.md) | Dead code agent | Owns unreachable block and unused binding removal. |
| [Escape analysis agent](escape-agent.md) | Escape analysis agent | Owns the escape analysis that moves allocations to the stack. |
| [Loop optimiser agent](loop-opt-agent.md) | Loop optimiser agent | Owns invariant hoisting, unrolling and the tail-call-to-loop conversion. |
| [SIR to backend IR agent](ir-lowering-agent.md) | SIR to backend IR agent | Owns the shared lowering skeleton every backend uses. |
| [Orchestrator agent](orchestrator-agent.md) | Orchestrator agent | Plans a task, assigns sub-agents and merges their results under one budget. |
| [Planner agent](planner-agent.md) | Planner agent | Turns a goal into a numbered plan with acceptance checks before any code is written. |
| [Reviewer agent](reviewer-agent.md) | Reviewer agent | Reviews a patch against the spec, the lint set and the test evidence. |
| [Patcher agent](patcher-agent.md) | Patcher agent | Applies a minimal AST-level patch and refuses a patch that touches more than the task needs. |
| [Merge agent](merge-agent.md) | Merge agent | Merges parallel branches, resolves conflicts and reruns the affected tests. |
| [Memory keeper agent](memory-keeper-agent.md) | Memory keeper agent | Maintains the project memory store: decisions, glossary terms and open questions. |
| [Budget auditor agent](budget-auditor-agent.md) | Budget auditor agent | Audits token and time budgets per task and reports the worst ten runs. |
| [Trace analyst agent](trace-analyst-agent.md) | Trace analyst agent | Reads traces and reports the slowest and most expensive spans. |
| [Policy agent](policy-agent.md) | Policy agent | Owns the tool allow-lists and guardrails and reviews every new tool binding. |
| [Handoff agent](handoff-agent.md) | Handoff agent | Owns the handoff protocol, its payload schema and its failure paths. |
| [Conformance agent](conformance-agent.md) | Conformance agent | Runs the shared corpus on every backend and files a divergence with a minimal repro. |
| [Differential fuzz agent](fuzz-agent.md) | Differential fuzz agent | Generates random programs and compares two backends on stdout and exit code. |
| [Property test agent](property-agent.md) | Property test agent | Writes property tests for the compiler's own transforms, such as fold and inline. |
| [Corpus curator agent](corpus-agent.md) | Corpus curator agent | Curates the test corpus: deduplicates, labels and keeps every case minimal. |
| [Regression triage agent](triage-agent.md) | Regression triage agent | Bisects a failure to the commit and the pass that introduced it. |
| [Spec writer agent](spec-writer-agent.md) | Spec writer agent | Writes and edits the language spec from the grammar and the type rules. |
| [Reference writer agent](reference-writer-agent.md) | Reference writer agent | Writes the reference pages, one per construct, from the compiler's own tables. |
| [Changelog agent](changelog-agent.md) | Changelog agent | Turns merged work packages into release notes with migration notes. |
| [Migration guide agent](migration-agent.md) | Migration guide agent | Writes the migration note for every breaking change, with a before and after example. |
| [Syntax designer](syntax-designer.md) | Syntax designer | Proposes syntax changes with a grammar diff and a corpus impact estimate. |
| [Type system designer](type-designer.md) | Type system designer | Owns the type system rules and the soundness argument for each change. |
| [Effects designer](effects-designer.md) | Effects designer | Owns the effect set, the capability model and the handler rules. |
| [Standard library designer](stdlib-designer.md) | Standard library designer | Owns the module list, the API style guide and the deprecation policy. |
| [Grammar editor](grammar-editor.md) | Grammar editor | Keeps the grammar file, the parser and the formatter generated from one source. |
| [Diagnostic renderer agent](diagnostic-agent.md) | Diagnostic renderer agent | Owns the text, JSON and SARIF renderers and their golden tests. |
| [Error message agent](message-agent.md) | Error message agent | Owns the cause and fix text of every diagnostic and its example. |
| [Incremental engine agent](incremental-agent.md) | Incremental engine agent | Owns the query graph, content hashing and cache invalidation. |
| [Build driver agent](build-driver-agent.md) | Build driver agent | Owns target selection, parallel build and the deterministic output rules. |
| [Package manager agent](package-agent.md) | Package manager agent | Owns resolution, the lock file, workspaces and the registry client. |
| [Release manager agent](release-agent.md) | Release manager agent | Owns the release checklist, version bumps and the artifact hashes. |
| [Benchmark agent](bench-agent.md) | Benchmark agent | Owns the token benchmark and the performance benchmark and their reports. |
| [Security auditor agent](security-agent.md) | Security auditor agent | Reviews unsafe, extern and capability changes and audits the sandbox. |
| [Performance agent](perf-agent.md) | Performance agent | Owns the cost model and the per-target performance ratios. |
| [Property verifier](property-verifier.md) | Property verifier | Turns spec claims into property tests and reports which claims have no test. |
| [Formal methods agent](formal-agent.md) | Formal methods agent | Writes proof obligations for the type checker core and the SIR verifier. |
| [Mutation testing agent](mutation-agent.md) | Mutation testing agent | Injects faults into the compiler and reports tests that did not catch them. |
| [Model checking agent](model-check-agent.md) | Model checking agent | Model checks the concurrency lowering and the lock order checker. |
| [Coverage agent](coverage-agent.md) | Coverage agent | Tracks corpus coverage per pass and files the gaps. |
| [Spec mining agent](spec-mining-agent.md) | Spec mining agent | Reads the implementation and proposes spec text where the spec is silent. |
| [Soundness agent](soundness-agent.md) | Soundness agent | Maintains the soundness argument for the type system and the effect system. |
| [Differential testing agent](differential-agent.md) | Differential testing agent | Compares two backends or two compiler versions on the same corpus. |
| [Sanitizer agent](sanitizer-agent.md) | Sanitizer agent | Runs generated code under target sanitizers and reports undefined behaviour. |
| [Proof librarian](proof-librarian.md) | Proof librarian | Keeps the proof scripts building and links each proof to its spec section. |
| [Token economy researcher](token-economy-agent.md) | Token economy researcher | Measures token use per task and proposes compiler features that lower it. |
| [Prompt evaluation agent](prompt-eval-agent.md) | Prompt evaluation agent | Builds the example set and scores model output for Setu correctness. |
| [Model router researcher](model-router-agent.md) | Model router researcher | Studies which model tier fits which agent role at the lowest cost. |
| [Compiler literature agent](compiler-lit-agent.md) | Compiler literature agent | Reads papers on multi-target compilers and writes one-page notes. |
| [Agent protocol researcher](agent-protocol-agent.md) | Agent protocol researcher | Studies agent handoff and tool protocols and proposes the runtime API. |
| [Benchmark designer](benchmark-agent.md) | Benchmark designer | Designs the 40-turn benchmark task and its grader. |
| [Language survey agent](language-survey-agent.md) | Language survey agent | Compares Setu's constructs with Rust, TypeScript, Kotlin and Swift. |
| [Community researcher](community-agent.md) | Community researcher | Reads user issues and proposes the top ten language changes. |
| [On-call agent](oncall-agent.md) | On-call agent | Triage of compiler crashes and wrong-output reports within one working day. |
| [Telemetry agent](telemetry-agent.md) | Telemetry agent | Owns the opt-in usage counters and the privacy rules for them. |
| [Cost agent](cost-agent.md) | Cost agent | Tracks the monthly API and CI spend and reports variance against the plan. |
| [Docs site agent](docs-site-agent.md) | Docs site agent | Builds the static documentation site and checks every link. |
| [Tutorial agent](tutorial-agent.md) | Tutorial agent | Writes the guided tutorial and keeps its examples compiling. |
| [Support agent](support-agent.md) | Support agent | Answers user questions from the docs and files doc bugs when the answer is missing. |
| [Index keeper](index-keeper.md) | Index keeper | Maintains INDEX.md and every folder index; fails the build on a broken link. |
| [Glossary keeper](glossary-keeper.md) | Glossary keeper | Adds a term to the glossary the first time it is used in a doc. |
| [FAQ keeper](faq-keeper.md) | FAQ keeper | Turns repeated support answers into FAQ entries. |
| [Decision log keeper](decision-log-keeper.md) | Decision log keeper | Keeps the ADR log complete and marks superseded decisions. |
| [Link checker](link-checker.md) | Link checker | Checks every relative link in the docs set on each build. |
| [Ledger agent](ledger-agent.md) | Ledger agent | Owns the progress ledger: its format, its writer and the rule that no edit lands without a line. |
| [Checkpoint agent](checkpoint-agent.md) | Checkpoint agent | Owns the checkpoint record and the resume path. |
| [Assumption keeper](assumption-keeper.md) | Assumption keeper | Owns the assumption log: entries, expiry and re-check. |
| [Constraint pin agent](constraint-pin-agent.md) | Constraint pin agent | Turns a constraint in the task statement into a pinned, enforced record. |
| [Gate runner agent](gate-runner-agent.md) | Gate runner agent | Runs the four gates at a step boundary and stops the task on a failure. |
| [Rollback agent](rollback-agent.md) | Rollback agent | Owns atomic steps: apply, verify, and revert to the checkpoint on failure. |
| [Mistake budget agent](mistake-budget-agent.md) | Mistake budget agent | Counts failed gates and enforces the stop rule of three. |
| [Session resume agent](session-resume-agent.md) | Session resume agent | Rebuilds a working context from a handoff payload in a fresh session. |
| [Drift detector agent](drift-detector-agent.md) | Drift detector agent | Compares the summary an agent holds with the file on disk and forces a recompute. |
| [Stale summary agent](stale-summary-agent.md) | Stale summary agent | Owns the hash contract that makes a stale summary impossible to use. |
| [Duplicate helper agent](duplicate-helper-agent.md) | Duplicate helper agent | Owns the AST duplicate check and reports the two locations. |
| [Edge-case agent](edge-case-agent.md) | Edge-case agent | Owns the 60-input edge-case corpus and the generated property tests. |
| [Long-task benchmark agent](long-task-benchmark-agent.md) | Long-task benchmark agent | Owns the 200-step benchmark task and its grader. |
| [Replay agent](replay-agent.md) | Replay agent | Owns checkpoint replay with recorded effect handlers. |
| [Postmortem agent](postmortem-agent.md) | Postmortem agent | Turns a failed run into a regression case and a short postmortem. |
| [Fleet registry agent](fleet-registry-agent.md) | Fleet registry agent | Owns the agent registry generated from the document data. |
| [Fleet budget agent](fleet-budget-agent.md) | Fleet budget agent | Owns per-group budgets and their enforcement. |
| [Owner check agent](owner-check-agent.md) | Owner check agent | Checks that every document has exactly one owner agent. |
| [Context budget agent](context-budget-agent.md) | Context budget agent | Owns the four-bucket context allocator. |
| [Summary diff agent](summary-diff-agent.md) | Summary diff agent | Produces the delta between two summaries so an agent re-reads only what changed. |
| [Self-check agent](self-check-agent.md) | Self-check agent | Runs the five self-check questions before a task claims done. |
| [Scope creep agent](scope-creep-agent.md) | Scope creep agent | Compares the AST diff with the ledger and reports the ratio. |
| [Wrong file agent](wrong-file-agent.md) | Wrong file agent | Resolves paths, refuses writes outside the ledger and to generated files. |
| [Long-task metrics agent](long-task-metrics-agent.md) | Long-task metrics agent | Builds the long-task dashboard from traces. |
| [Document owner agent](doc-owner-agent.md) | Document owner agent | Keeps the owner link on every page consistent with the registry. |
| [Deep-dive writer agent](deep-dive-writer-agent.md) | Deep-dive writer agent | Adds the pitfalls, edge cases and family guides to the documents. |
| [Fleet handoff agent](fleet-handoff-agent.md) | Fleet handoff agent | Validates every handoff payload against the target agent's input type. |
| [Fleet merge agent](fleet-merge-agent.md) | Fleet merge agent | Merges parallel branches from two unit owners and reruns the affected gates. |
| [Task planner agent](task-planner-agent.md) | Task planner agent | Writes the ledger for a task before any code is written. |
| [Task reviewer agent](task-reviewer-agent.md) | Task reviewer agent | Reviews a patch against the ledger, the spec sentence and the gate results. |
| [Integer literals owner agent](lang-int-literal-agent.md) | Integer literals owner agent | Owns the reference page, the pitfalls list and the corpus case for integer literals. |
| [Float literals owner agent](lang-float-literal-agent.md) | Float literals owner agent | Owns the reference page, the pitfalls list and the corpus case for float literals. |
| [String literals owner agent](lang-string-literal-agent.md) | String literals owner agent | Owns the reference page, the pitfalls list and the corpus case for string literals. |
| [Template strings owner agent](lang-template-string-agent.md) | Template strings owner agent | Owns the reference page, the pitfalls list and the corpus case for template strings. |
| [Raw strings owner agent](lang-raw-string-agent.md) | Raw strings owner agent | Owns the reference page, the pitfalls list and the corpus case for raw strings. |
| [Boolean literals owner agent](lang-bool-literal-agent.md) | Boolean literals owner agent | Owns the reference page, the pitfalls list and the corpus case for boolean literals. |
| [Null and Option owner agent](lang-null-literal-agent.md) | Null and Option owner agent | Owns the reference page, the pitfalls list and the corpus case for null and option. |
| [List literals owner agent](lang-list-literal-agent.md) | List literals owner agent | Owns the reference page, the pitfalls list and the corpus case for list literals. |
| [Map literals owner agent](lang-map-literal-agent.md) | Map literals owner agent | Owns the reference page, the pitfalls list and the corpus case for map literals. |
| [Set literals owner agent](lang-set-literal-agent.md) | Set literals owner agent | Owns the reference page, the pitfalls list and the corpus case for set literals. |
| [Tuple literals owner agent](lang-tuple-literal-agent.md) | Tuple literals owner agent | Owns the reference page, the pitfalls list and the corpus case for tuple literals. |
| [Range literals owner agent](lang-range-literal-agent.md) | Range literals owner agent | Owns the reference page, the pitfalls list and the corpus case for range literals. |
| [Operator precedence and associativity owner agent](lang-operator-precedence-agent.md) | Operator precedence and associativity owner agent | Owns the reference page, the pitfalls list and the corpus case for operator precedence and associativity. |
| [Pipe operator owner agent](lang-pipe-operator-agent.md) | Pipe operator owner agent | Owns the reference page, the pitfalls list and the corpus case for pipe operator. |
| [Primitive types owner agent](lang-primitive-types-agent.md) | Primitive types owner agent | Owns the reference page, the pitfalls list and the corpus case for primitive types. |
| [Local type inference owner agent](lang-type-inference-agent.md) | Local type inference owner agent | Owns the reference page, the pitfalls list and the corpus case for local type inference. |
| [Struct types owner agent](lang-struct-type-agent.md) | Struct types owner agent | Owns the reference page, the pitfalls list and the corpus case for struct types. |
| [Enum and sum types owner agent](lang-enum-type-agent.md) | Enum and sum types owner agent | Owns the reference page, the pitfalls list and the corpus case for enum and sum types. |
| [Union types owner agent](lang-union-type-agent.md) | Union types owner agent | Owns the reference page, the pitfalls list and the corpus case for union types. |
| [Optional types owner agent](lang-optional-type-agent.md) | Optional types owner agent | Owns the reference page, the pitfalls list and the corpus case for optional types. |
| [Result types owner agent](lang-result-type-agent.md) | Result types owner agent | Owns the reference page, the pitfalls list and the corpus case for result types. |
| [Generic types owner agent](lang-generic-type-agent.md) | Generic types owner agent | Owns the reference page, the pitfalls list and the corpus case for generic types. |
| [Type aliases owner agent](lang-type-alias-agent.md) | Type aliases owner agent | Owns the reference page, the pitfalls list and the corpus case for type aliases. |
| [Opaque types owner agent](lang-opaque-type-agent.md) | Opaque types owner agent | Owns the reference page, the pitfalls list and the corpus case for opaque types. |
| [Traits and interfaces owner agent](lang-trait-interface-agent.md) | Traits and interfaces owner agent | Owns the reference page, the pitfalls list and the corpus case for traits and interfaces. |
| [Type parameter bounds owner agent](lang-type-parameters-agent.md) | Type parameter bounds owner agent | Owns the reference page, the pitfalls list and the corpus case for type parameter bounds. |
| [Type narrowing owner agent](lang-type-narrowing-agent.md) | Type narrowing owner agent | Owns the reference page, the pitfalls list and the corpus case for type narrowing. |
| [Unit type owner agent](lang-unit-type-agent.md) | Unit type owner agent | Owns the reference page, the pitfalls list and the corpus case for unit type. |
| [Never type owner agent](lang-never-type-agent.md) | Never type owner agent | Owns the reference page, the pitfalls list and the corpus case for never type. |
| [Collection types owner agent](lang-collection-types-agent.md) | Collection types owner agent | Owns the reference page, the pitfalls list and the corpus case for collection types. |
| [Immutable let bindings owner agent](lang-let-binding-agent.md) | Immutable let bindings owner agent | Owns the reference page, the pitfalls list and the corpus case for immutable let bindings. |
| [Mutable bindings owner agent](lang-mut-binding-agent.md) | Mutable bindings owner agent | Owns the reference page, the pitfalls list and the corpus case for mutable bindings. |
| [Compile-time constants owner agent](lang-const-agent.md) | Compile-time constants owner agent | Owns the reference page, the pitfalls list and the corpus case for compile-time constants. |
| [Function declarations owner agent](lang-function-decl-agent.md) | Function declarations owner agent | Owns the reference page, the pitfalls list and the corpus case for function declarations. |
| [Methods and self owner agent](lang-method-decl-agent.md) | Methods and self owner agent | Owns the reference page, the pitfalls list and the corpus case for methods and self. |
| [Module declaration owner agent](lang-module-decl-agent.md) | Module declaration owner agent | Owns the reference page, the pitfalls list and the corpus case for module declaration. |
| [Imports and exports owner agent](lang-import-export-agent.md) | Imports and exports owner agent | Owns the reference page, the pitfalls list and the corpus case for imports and exports. |
| [Namespaces and qualified names owner agent](lang-namespace-agent.md) | Namespaces and qualified names owner agent | Owns the reference page, the pitfalls list and the corpus case for namespaces and qualified names. |
| [Visibility modifiers owner agent](lang-visibility-agent.md) | Visibility modifiers owner agent | Owns the reference page, the pitfalls list and the corpus case for visibility modifiers. |
| [Attributes owner agent](lang-attribute-agent.md) | Attributes owner agent | Owns the reference page, the pitfalls list and the corpus case for attributes. |
| [Extern declarations owner agent](lang-extern-decl-agent.md) | Extern declarations owner agent | Owns the reference page, the pitfalls list and the corpus case for extern declarations. |
| [Macro declarations owner agent](lang-macro-decl-agent.md) | Macro declarations owner agent | Owns the reference page, the pitfalls list and the corpus case for macro declarations. |
| [if / else owner agent](lang-if-else-agent.md) | if / else owner agent | Owns the reference page, the pitfalls list and the corpus case for if / else. |
| [if as an expression owner agent](lang-if-expression-agent.md) | if as an expression owner agent | Owns the reference page, the pitfalls list and the corpus case for if as an expression. |
| [match expressions owner agent](lang-match-expression-agent.md) | match expressions owner agent | Owns the reference page, the pitfalls list and the corpus case for match expressions. |
| [for loops owner agent](lang-for-loop-agent.md) | for loops owner agent | Owns the reference page, the pitfalls list and the corpus case for for loops. |
| [while loops owner agent](lang-while-loop-agent.md) | while loops owner agent | Owns the reference page, the pitfalls list and the corpus case for while loops. |
| [break and continue owner agent](lang-loop-control-agent.md) | break and continue owner agent | Owns the reference page, the pitfalls list and the corpus case for break and continue. |
| [Labelled loops owner agent](lang-labelled-break-agent.md) | Labelled loops owner agent | Owns the reference page, the pitfalls list and the corpus case for labelled loops. |
| [Return owner agent](lang-return-agent.md) | Return owner agent | Owns the reference page, the pitfalls list and the corpus case for return. |
| [Throw and panic owner agent](lang-throw-agent.md) | Throw and panic owner agent | Owns the reference page, the pitfalls list and the corpus case for throw and panic. |
| [try and catch owner agent](lang-try-catch-agent.md) | try and catch owner agent | Owns the reference page, the pitfalls list and the corpus case for try and catch. |
| [defer owner agent](lang-defer-agent.md) | defer owner agent | Owns the reference page, the pitfalls list and the corpus case for defer. |
| [Guard clauses owner agent](lang-guard-clause-agent.md) | Guard clauses owner agent | Owns the reference page, the pitfalls list and the corpus case for guard clauses. |
| [Comprehensions owner agent](lang-comprehension-agent.md) | Comprehensions owner agent | Owns the reference page, the pitfalls list and the corpus case for comprehensions. |
| [Closures owner agent](lang-closures-agent.md) | Closures owner agent | Owns the reference page, the pitfalls list and the corpus case for closures. |
| [Default arguments owner agent](lang-default-args-agent.md) | Default arguments owner agent | Owns the reference page, the pitfalls list and the corpus case for default arguments. |
| [Named arguments owner agent](lang-named-args-agent.md) | Named arguments owner agent | Owns the reference page, the pitfalls list and the corpus case for named arguments. |
| [Variadic parameters owner agent](lang-variadics-agent.md) | Variadic parameters owner agent | Owns the reference page, the pitfalls list and the corpus case for variadic parameters. |
| [Overloading owner agent](lang-overloading-agent.md) | Overloading owner agent | Owns the reference page, the pitfalls list and the corpus case for overloading. |
| [Higher-order functions owner agent](lang-higher-order-agent.md) | Higher-order functions owner agent | Owns the reference page, the pitfalls list and the corpus case for higher-order functions. |
| [Recursion and tail calls owner agent](lang-recursion-agent.md) | Recursion and tail calls owner agent | Owns the reference page, the pitfalls list and the corpus case for recursion and tail calls. |
| [Inline functions owner agent](lang-inline-agent.md) | Inline functions owner agent | Owns the reference page, the pitfalls list and the corpus case for inline functions. |
| [Async functions owner agent](lang-async-fn-agent.md) | Async functions owner agent | Owns the reference page, the pitfalls list and the corpus case for async functions. |
| [Generators owner agent](lang-generators-agent.md) | Generators owner agent | Owns the reference page, the pitfalls list and the corpus case for generators. |
| [Error values owner agent](lang-error-values-agent.md) | Error values owner agent | Owns the reference page, the pitfalls list and the corpus case for error values. |
| [panic and abort owner agent](lang-panic-agent.md) | panic and abort owner agent | Owns the reference page, the pitfalls list and the corpus case for panic and abort. |
| [Error propagation with ? owner agent](lang-propagation-agent.md) | Error propagation with ? owner agent | Owns the reference page, the pitfalls list and the corpus case for error propagation with ?. |
| [Error type hierarchy owner agent](lang-error-types-agent.md) | Error type hierarchy owner agent | Owns the reference page, the pitfalls list and the corpus case for error type hierarchy. |
| [Assertions owner agent](lang-assertions-agent.md) | Assertions owner agent | Owns the reference page, the pitfalls list and the corpus case for assertions. |
| [Contracts owner agent](lang-contracts-agent.md) | Contracts owner agent | Owns the reference page, the pitfalls list and the corpus case for contracts. |
| [Checked exceptions at the boundary owner agent](lang-checked-boundary-agent.md) | Checked exceptions at the boundary owner agent | Owns the reference page, the pitfalls list and the corpus case for checked exceptions at the boundary. |
| [Diagnostic annotations owner agent](lang-diagnostic-annotation-agent.md) | Diagnostic annotations owner agent | Owns the reference page, the pitfalls list and the corpus case for diagnostic annotations. |
| [spawn owner agent](lang-spawn-agent.md) | spawn owner agent | Owns the reference page, the pitfalls list and the corpus case for spawn. |
| [Channels owner agent](lang-channels-agent.md) | Channels owner agent | Owns the reference page, the pitfalls list and the corpus case for channels. |
| [Mutex owner agent](lang-mutex-agent.md) | Mutex owner agent | Owns the reference page, the pitfalls list and the corpus case for mutex. |
| [Atomics owner agent](lang-atomic-agent.md) | Atomics owner agent | Owns the reference page, the pitfalls list and the corpus case for atomics. |
| [select owner agent](lang-select-agent.md) | select owner agent | Owns the reference page, the pitfalls list and the corpus case for select. |
| [Timeouts owner agent](lang-timeout-agent.md) | Timeouts owner agent | Owns the reference page, the pitfalls list and the corpus case for timeouts. |
| [Cancellation owner agent](lang-cancellation-agent.md) | Cancellation owner agent | Owns the reference page, the pitfalls list and the corpus case for cancellation. |
| [Shared state owner agent](lang-shared-state-agent.md) | Shared state owner agent | Owns the reference page, the pitfalls list and the corpus case for shared state. |
| [Task groups owner agent](lang-task-groups-agent.md) | Task groups owner agent | Owns the reference page, the pitfalls list and the corpus case for task groups. |
| [await owner agent](lang-await-agent.md) | await owner agent | Owns the reference page, the pitfalls list and the corpus case for await. |
| [Parallel for owner agent](lang-parallel-for-agent.md) | Parallel for owner agent | Owns the reference page, the pitfalls list and the corpus case for parallel for. |
| [Actors owner agent](lang-actor-agent.md) | Actors owner agent | Owns the reference page, the pitfalls list and the corpus case for actors. |
| [Effect declarations owner agent](lang-effect-decl-agent.md) | Effect declarations owner agent | Owns the reference page, the pitfalls list and the corpus case for effect declarations. |
| [Pure and impure functions owner agent](lang-purity-agent.md) | Pure and impure functions owner agent | Owns the reference page, the pitfalls list and the corpus case for pure and impure functions. |
| [IO effect owner agent](lang-io-effect-agent.md) | IO effect owner agent | Owns the reference page, the pitfalls list and the corpus case for io effect. |
| [Async effect owner agent](lang-async-effect-agent.md) | Async effect owner agent | Owns the reference page, the pitfalls list and the corpus case for async effect. |
| [Network effect owner agent](lang-network-effect-agent.md) | Network effect owner agent | Owns the reference page, the pitfalls list and the corpus case for network effect. |
| [Filesystem effect owner agent](lang-fs-effect-agent.md) | Filesystem effect owner agent | Owns the reference page, the pitfalls list and the corpus case for filesystem effect. |
| [Database effect owner agent](lang-db-effect-agent.md) | Database effect owner agent | Owns the reference page, the pitfalls list and the corpus case for database effect. |
| [Randomness effect owner agent](lang-random-effect-agent.md) | Randomness effect owner agent | Owns the reference page, the pitfalls list and the corpus case for randomness effect. |
| [Time effect owner agent](lang-time-effect-agent.md) | Time effect owner agent | Owns the reference page, the pitfalls list and the corpus case for time effect. |
| [Effect handlers owner agent](lang-effect-handlers-agent.md) | Effect handlers owner agent | Owns the reference page, the pitfalls list and the corpus case for effect handlers. |
| [Package manifest owner agent](lang-package-manifest-agent.md) | Package manifest owner agent | Owns the reference page, the pitfalls list and the corpus case for package manifest. |
| [Module resolution owner agent](lang-module-resolution-agent.md) | Module resolution owner agent | Owns the reference page, the pitfalls list and the corpus case for module resolution. |
| [Version constraints owner agent](lang-version-constraints-agent.md) | Version constraints owner agent | Owns the reference page, the pitfalls list and the corpus case for version constraints. |
| [Workspaces owner agent](lang-workspace-agent.md) | Workspaces owner agent | Owns the reference page, the pitfalls list and the corpus case for workspaces. |
| [Build scripts owner agent](lang-build-script-agent.md) | Build scripts owner agent | Owns the reference page, the pitfalls list and the corpus case for build scripts. |
| [Conditional compilation owner agent](lang-conditional-compilation-agent.md) | Conditional compilation owner agent | Owns the reference page, the pitfalls list and the corpus case for conditional compilation. |
| [The prelude owner agent](lang-prelude-agent.md) | The prelude owner agent | Owns the reference page, the pitfalls list and the corpus case for the prelude. |
| [Capability declaration owner agent](lang-capabilities-agent.md) | Capability declaration owner agent | Owns the reference page, the pitfalls list and the corpus case for capability declaration. |
| [Compile-time evaluation owner agent](lang-comptime-agent.md) | Compile-time evaluation owner agent | Owns the reference page, the pitfalls list and the corpus case for compile-time evaluation. |
| [Derive owner agent](lang-derive-agent.md) | Derive owner agent | Owns the reference page, the pitfalls list and the corpus case for derive. |
| [quote and unquote owner agent](lang-quote-unquote-agent.md) | quote and unquote owner agent | Owns the reference page, the pitfalls list and the corpus case for quote and unquote. |
| [Type-level functions owner agent](lang-type-functions-agent.md) | Type-level functions owner agent | Owns the reference page, the pitfalls list and the corpus case for type-level functions. |
| [Reflection owner agent](lang-reflection-agent.md) | Reflection owner agent | Owns the reference page, the pitfalls list and the corpus case for reflection. |
| [Codegen attributes owner agent](lang-codegen-attributes-agent.md) | Codegen attributes owner agent | Owns the reference page, the pitfalls list and the corpus case for codegen attributes. |
| [Macro hygiene owner agent](lang-macro-hygiene-agent.md) | Macro hygiene owner agent | Owns the reference page, the pitfalls list and the corpus case for macro hygiene. |
| [Lint directives owner agent](lang-lint-directives-agent.md) | Lint directives owner agent | Owns the reference page, the pitfalls list and the corpus case for lint directives. |
| [Agent blocks owner agent](lang-agent-block-agent.md) | Agent blocks owner agent | Owns the reference page, the pitfalls list and the corpus case for agent blocks. |
| [Task blocks owner agent](lang-task-block-agent.md) | Task blocks owner agent | Owns the reference page, the pitfalls list and the corpus case for task blocks. |
| [Tool bindings owner agent](lang-tool-binding-agent.md) | Tool bindings owner agent | Owns the reference page, the pitfalls list and the corpus case for tool bindings. |
| [Prompt templates owner agent](lang-prompt-template-agent.md) | Prompt templates owner agent | Owns the reference page, the pitfalls list and the corpus case for prompt templates. |
| [Context packs owner agent](lang-context-pack-agent.md) | Context packs owner agent | Owns the reference page, the pitfalls list and the corpus case for context packs. |
| [Budget guards owner agent](lang-budget-guard-agent.md) | Budget guards owner agent | Owns the reference page, the pitfalls list and the corpus case for budget guards. |
| [Memory store owner agent](lang-memory-store-agent.md) | Memory store owner agent | Owns the reference page, the pitfalls list and the corpus case for memory store. |
| [Handoff protocol owner agent](lang-handoff-agent.md) | Handoff protocol owner agent | Owns the reference page, the pitfalls list and the corpus case for handoff protocol. |
| [Schema-typed model calls owner agent](lang-llm-call-agent.md) | Schema-typed model calls owner agent | Owns the reference page, the pitfalls list and the corpus case for schema-typed model calls. |
| [Retry and repair policy owner agent](lang-retry-policy-agent.md) | Retry and repair policy owner agent | Owns the reference page, the pitfalls list and the corpus case for retry and repair policy. |
| [Traces and telemetry owner agent](lang-telemetry-agent.md) | Traces and telemetry owner agent | Owns the reference page, the pitfalls list and the corpus case for traces and telemetry. |
| [Guardrails and policy owner agent](lang-guardrail-agent.md) | Guardrails and policy owner agent | Owns the reference page, the pitfalls list and the corpus case for guardrails and policy. |
| [Source loader pass agent](pass-source-loader-agent.md) | Source loader pass agent | Owns the source loader pass: its code, its checks, its snapshot test and its page. |
| [Lexer pass agent](pass-lexer-agent.md) | Lexer pass agent | Owns the lexer pass: its code, its checks, its snapshot test and its page. |
| [Parser pass agent](pass-parser-agent.md) | Parser pass agent | Owns the parser pass: its code, its checks, its snapshot test and its page. |
| [CST to AST lowering pass agent](pass-cst-to-ast-agent.md) | CST to AST lowering pass agent | Owns the cst to ast lowering pass: its code, its checks, its snapshot test and its page. |
| [Import resolver pass agent](pass-import-resolver-agent.md) | Import resolver pass agent | Owns the import resolver pass: its code, its checks, its snapshot test and its page. |
| [Name resolution pass agent](pass-name-resolution-agent.md) | Name resolution pass agent | Owns the name resolution pass: its code, its checks, its snapshot test and its page. |
| [Macro expander pass agent](pass-macro-expander-agent.md) | Macro expander pass agent | Owns the macro expander pass: its code, its checks, its snapshot test and its page. |
| [Attribute checker pass agent](pass-attribute-checker-agent.md) | Attribute checker pass agent | Owns the attribute checker pass: its code, its checks, its snapshot test and its page. |
| [Constant evaluator pass agent](pass-const-evaluator-agent.md) | Constant evaluator pass agent | Owns the constant evaluator pass: its code, its checks, its snapshot test and its page. |
| [Type checker pass agent](pass-type-checker-agent.md) | Type checker pass agent | Owns the type checker pass: its code, its checks, its snapshot test and its page. |
| [Exhaustiveness checker pass agent](pass-exhaustiveness-checker-agent.md) | Exhaustiveness checker pass agent | Owns the exhaustiveness checker pass: its code, its checks, its snapshot test and its page. |
| [Ownership and borrow checker pass agent](pass-borrow-checker-agent.md) | Ownership and borrow checker pass agent | Owns the ownership and borrow checker pass: its code, its checks, its snapshot test and its page. |
| [Effect checker pass agent](pass-effect-checker-agent.md) | Effect checker pass agent | Owns the effect checker pass: its code, its checks, its snapshot test and its page. |
| [Capability checker pass agent](pass-capability-checker-agent.md) | Capability checker pass agent | Owns the capability checker pass: its code, its checks, its snapshot test and its page. |
| [Contract checker pass agent](pass-contract-checker-agent.md) | Contract checker pass agent | Owns the contract checker pass: its code, its checks, its snapshot test and its page. |
| [Pattern matrix builder pass agent](pass-pattern-matrix-builder-agent.md) | Pattern matrix builder pass agent | Owns the pattern matrix builder pass: its code, its checks, its snapshot test and its page. |
| [HIR to SIR lowering pass agent](pass-hir-to-sir-agent.md) | HIR to SIR lowering pass agent | Owns the hir to sir lowering pass: its code, its checks, its snapshot test and its page. |
| [SIR verifier pass agent](pass-sir-verifier-agent.md) | SIR verifier pass agent | Owns the sir verifier pass: its code, its checks, its snapshot test and its page. |
| [Monomorphiser pass agent](pass-monomorphiser-agent.md) | Monomorphiser pass agent | Owns the monomorphiser pass: its code, its checks, its snapshot test and its page. |
| [Closure converter pass agent](pass-closure-converter-agent.md) | Closure converter pass agent | Owns the closure converter pass: its code, its checks, its snapshot test and its page. |
| [Drop and defer inserter pass agent](pass-drop-inserter-agent.md) | Drop and defer inserter pass agent | Owns the drop and defer inserter pass: its code, its checks, its snapshot test and its page. |
| [Async lowering pass agent](pass-async-lowering-agent.md) | Async lowering pass agent | Owns the async lowering pass: its code, its checks, its snapshot test and its page. |
| [Effect handler lowering pass agent](pass-effect-lowering-agent.md) | Effect handler lowering pass agent | Owns the effect handler lowering pass: its code, its checks, its snapshot test and its page. |
| [Match lowering pass agent](pass-match-lowering-agent.md) | Match lowering pass agent | Owns the match lowering pass: its code, its checks, its snapshot test and its page. |
| [Inliner pass agent](pass-inline-pass-agent.md) | Inliner pass agent | Owns the inliner pass: its code, its checks, its snapshot test and its page. |
| [Constant folding pass agent](pass-const-fold-agent.md) | Constant folding pass agent | Owns the constant folding pass: its code, its checks, its snapshot test and its page. |
| [Common subexpression elimination pass agent](pass-cse-agent.md) | Common subexpression elimination pass agent | Owns the common subexpression elimination pass: its code, its checks, its snapshot test and its page. |
| [Dead code elimination pass agent](pass-dce-agent.md) | Dead code elimination pass agent | Owns the dead code elimination pass: its code, its checks, its snapshot test and its page. |
| [Escape analysis pass agent](pass-escape-analysis-agent.md) | Escape analysis pass agent | Owns the escape analysis pass: its code, its checks, its snapshot test and its page. |
| [Loop optimiser pass agent](pass-loop-optimiser-agent.md) | Loop optimiser pass agent | Owns the loop optimiser pass: its code, its checks, its snapshot test and its page. |
| [SIR to backend IR pass agent](pass-sir-to-backend-ir-agent.md) | SIR to backend IR pass agent | Owns the sir to backend ir pass: its code, its checks, its snapshot test and its page. |
| [Type erasure and monomorphisation per target pass agent](pass-type-erasure-agent.md) | Type erasure and monomorphisation per target pass agent | Owns the type erasure and monomorphisation per target pass: its code, its checks, its snapshot test and its page. |
| [Name mangler pass agent](pass-name-mangler-agent.md) | Name mangler pass agent | Owns the name mangler pass: its code, its checks, its snapshot test and its page. |
| [Import rewriter pass agent](pass-import-rewriter-agent.md) | Import rewriter pass agent | Owns the import rewriter pass: its code, its checks, its snapshot test and its page. |
| [Runtime shim selector pass agent](pass-runtime-shim-selector-agent.md) | Runtime shim selector pass agent | Owns the runtime shim selector pass: its code, its checks, its snapshot test and its page. |
| [Code emitter pass agent](pass-code-emitter-agent.md) | Code emitter pass agent | Owns the code emitter pass: its code, its checks, its snapshot test and its page. |
| [Source map writer pass agent](pass-source-map-writer-agent.md) | Source map writer pass agent | Owns the source map writer pass: its code, its checks, its snapshot test and its page. |
| [Output formatter check pass agent](pass-formatter-check-agent.md) | Output formatter check pass agent | Owns the output formatter check pass: its code, its checks, its snapshot test and its page. |
| [Linker pass agent](pass-linker-agent.md) | Linker pass agent | Owns the linker pass: its code, its checks, its snapshot test and its page. |
| [Diagnostic renderer pass agent](pass-diagnostic-renderer-agent.md) | Diagnostic renderer pass agent | Owns the diagnostic renderer pass: its code, its checks, its snapshot test and its page. |
| [Incremental engine pass agent](pass-incremental-engine-agent.md) | Incremental engine pass agent | Owns the incremental engine pass: its code, its checks, its snapshot test and its page. |
| [Conformance runner pass agent](pass-conformance-runner-agent.md) | Conformance runner pass agent | Owns the conformance runner pass: its code, its checks, its snapshot test and its page. |
| [SIR const agent](ir-const-agent.md) | SIR const agent | Owns the SIR `const` instruction: semantics, verifier rule, lowering and test. |
| [SIR copy agent](ir-copy-agent.md) | SIR copy agent | Owns the SIR `copy` instruction: semantics, verifier rule, lowering and test. |
| [SIR move agent](ir-move-agent.md) | SIR move agent | Owns the SIR `move` instruction: semantics, verifier rule, lowering and test. |
| [SIR alloc agent](ir-alloc-agent.md) | SIR alloc agent | Owns the SIR `alloc` instruction: semantics, verifier rule, lowering and test. |
| [SIR stack_alloc agent](ir-stack_alloc-agent.md) | SIR stack_alloc agent | Owns the SIR `stack_alloc` instruction: semantics, verifier rule, lowering and test. |
| [SIR field_get agent](ir-field_get-agent.md) | SIR field_get agent | Owns the SIR `field_get` instruction: semantics, verifier rule, lowering and test. |
| [SIR field_set agent](ir-field_set-agent.md) | SIR field_set agent | Owns the SIR `field_set` instruction: semantics, verifier rule, lowering and test. |
| [SIR tuple_get agent](ir-tuple_get-agent.md) | SIR tuple_get agent | Owns the SIR `tuple_get` instruction: semantics, verifier rule, lowering and test. |
| [SIR index_get agent](ir-index_get-agent.md) | SIR index_get agent | Owns the SIR `index_get` instruction: semantics, verifier rule, lowering and test. |
| [SIR index_set agent](ir-index_set-agent.md) | SIR index_set agent | Owns the SIR `index_set` instruction: semantics, verifier rule, lowering and test. |
| [SIR len agent](ir-len-agent.md) | SIR len agent | Owns the SIR `len` instruction: semantics, verifier rule, lowering and test. |
| [SIR call agent](ir-call-agent.md) | SIR call agent | Owns the SIR `call` instruction: semantics, verifier rule, lowering and test. |
| [SIR call_indirect agent](ir-call_indirect-agent.md) | SIR call_indirect agent | Owns the SIR `call_indirect` instruction: semantics, verifier rule, lowering and test. |
| [SIR method_call agent](ir-method_call-agent.md) | SIR method_call agent | Owns the SIR `method_call` instruction: semantics, verifier rule, lowering and test. |
| [SIR return agent](ir-return-agent.md) | SIR return agent | Owns the SIR `return` instruction: semantics, verifier rule, lowering and test. |
| [SIR jump agent](ir-jump-agent.md) | SIR jump agent | Owns the SIR `jump` instruction: semantics, verifier rule, lowering and test. |
| [SIR branch agent](ir-branch-agent.md) | SIR branch agent | Owns the SIR `branch` instruction: semantics, verifier rule, lowering and test. |
| [SIR switch_tag agent](ir-switch_tag-agent.md) | SIR switch_tag agent | Owns the SIR `switch_tag` instruction: semantics, verifier rule, lowering and test. |
| [SIR switch_val agent](ir-switch_val-agent.md) | SIR switch_val agent | Owns the SIR `switch_val` instruction: semantics, verifier rule, lowering and test. |
| [SIR phi agent](ir-phi-agent.md) | SIR phi agent | Owns the SIR `phi` instruction: semantics, verifier rule, lowering and test. |
| [SIR add agent](ir-add-agent.md) | SIR add agent | Owns the SIR `add` instruction: semantics, verifier rule, lowering and test. |
| [SIR sub agent](ir-sub-agent.md) | SIR sub agent | Owns the SIR `sub` instruction: semantics, verifier rule, lowering and test. |
| [SIR mul agent](ir-mul-agent.md) | SIR mul agent | Owns the SIR `mul` instruction: semantics, verifier rule, lowering and test. |
| [SIR div agent](ir-div-agent.md) | SIR div agent | Owns the SIR `div` instruction: semantics, verifier rule, lowering and test. |
| [SIR rem agent](ir-rem-agent.md) | SIR rem agent | Owns the SIR `rem` instruction: semantics, verifier rule, lowering and test. |
| [SIR fadd agent](ir-fadd-agent.md) | SIR fadd agent | Owns the SIR `fadd` instruction: semantics, verifier rule, lowering and test. |
| [SIR fdiv agent](ir-fdiv-agent.md) | SIR fdiv agent | Owns the SIR `fdiv` instruction: semantics, verifier rule, lowering and test. |
| [SIR cmp agent](ir-cmp-agent.md) | SIR cmp agent | Owns the SIR `cmp` instruction: semantics, verifier rule, lowering and test. |
| [SIR eq agent](ir-eq-agent.md) | SIR eq agent | Owns the SIR `eq` instruction: semantics, verifier rule, lowering and test. |
| [SIR not agent](ir-not-agent.md) | SIR not agent | Owns the SIR `not` instruction: semantics, verifier rule, lowering and test. |
| [SIR and agent](ir-and-agent.md) | SIR and agent | Owns the SIR `and` instruction: semantics, verifier rule, lowering and test. |
| [SIR or agent](ir-or-agent.md) | SIR or agent | Owns the SIR `or` instruction: semantics, verifier rule, lowering and test. |
| [SIR cast_int_float agent](ir-cast_int_float-agent.md) | SIR cast_int_float agent | Owns the SIR `cast_int_float` instruction: semantics, verifier rule, lowering and test. |
| [SIR cast_float_int agent](ir-cast_float_int-agent.md) | SIR cast_float_int agent | Owns the SIR `cast_float_int` instruction: semantics, verifier rule, lowering and test. |
| [SIR cast_string agent](ir-cast_string-agent.md) | SIR cast_string agent | Owns the SIR `cast_string` instruction: semantics, verifier rule, lowering and test. |
| [SIR str_concat agent](ir-str_concat-agent.md) | SIR str_concat agent | Owns the SIR `str_concat` instruction: semantics, verifier rule, lowering and test. |
| [SIR str_len agent](ir-str_len-agent.md) | SIR str_len agent | Owns the SIR `str_len` instruction: semantics, verifier rule, lowering and test. |
| [SIR str_slice agent](ir-str_slice-agent.md) | SIR str_slice agent | Owns the SIR `str_slice` instruction: semantics, verifier rule, lowering and test. |
| [SIR list_new agent](ir-list_new-agent.md) | SIR list_new agent | Owns the SIR `list_new` instruction: semantics, verifier rule, lowering and test. |
| [SIR list_push agent](ir-list_push-agent.md) | SIR list_push agent | Owns the SIR `list_push` instruction: semantics, verifier rule, lowering and test. |
| [SIR list_pop agent](ir-list_pop-agent.md) | SIR list_pop agent | Owns the SIR `list_pop` instruction: semantics, verifier rule, lowering and test. |
| [SIR list_get agent](ir-list_get-agent.md) | SIR list_get agent | Owns the SIR `list_get` instruction: semantics, verifier rule, lowering and test. |
| [SIR list_len agent](ir-list_len-agent.md) | SIR list_len agent | Owns the SIR `list_len` instruction: semantics, verifier rule, lowering and test. |
| [SIR list_iter agent](ir-list_iter-agent.md) | SIR list_iter agent | Owns the SIR `list_iter` instruction: semantics, verifier rule, lowering and test. |
| [SIR iter_next agent](ir-iter_next-agent.md) | SIR iter_next agent | Owns the SIR `iter_next` instruction: semantics, verifier rule, lowering and test. |
| [SIR map_new agent](ir-map_new-agent.md) | SIR map_new agent | Owns the SIR `map_new` instruction: semantics, verifier rule, lowering and test. |
| [SIR map_get agent](ir-map_get-agent.md) | SIR map_get agent | Owns the SIR `map_get` instruction: semantics, verifier rule, lowering and test. |
| [SIR map_set agent](ir-map_set-agent.md) | SIR map_set agent | Owns the SIR `map_set` instruction: semantics, verifier rule, lowering and test. |
| [SIR map_has agent](ir-map_has-agent.md) | SIR map_has agent | Owns the SIR `map_has` instruction: semantics, verifier rule, lowering and test. |
| [SIR map_del agent](ir-map_del-agent.md) | SIR map_del agent | Owns the SIR `map_del` instruction: semantics, verifier rule, lowering and test. |
| [SIR set_new agent](ir-set_new-agent.md) | SIR set_new agent | Owns the SIR `set_new` instruction: semantics, verifier rule, lowering and test. |
| [SIR set_add agent](ir-set_add-agent.md) | SIR set_add agent | Owns the SIR `set_add` instruction: semantics, verifier rule, lowering and test. |
| [SIR set_has agent](ir-set_has-agent.md) | SIR set_has agent | Owns the SIR `set_has` instruction: semantics, verifier rule, lowering and test. |
| [SIR struct_new agent](ir-struct_new-agent.md) | SIR struct_new agent | Owns the SIR `struct_new` instruction: semantics, verifier rule, lowering and test. |
| [SIR enum_new agent](ir-enum_new-agent.md) | SIR enum_new agent | Owns the SIR `enum_new` instruction: semantics, verifier rule, lowering and test. |
| [SIR enum_tag agent](ir-enum_tag-agent.md) | SIR enum_tag agent | Owns the SIR `enum_tag` instruction: semantics, verifier rule, lowering and test. |
| [SIR enum_payload agent](ir-enum_payload-agent.md) | SIR enum_payload agent | Owns the SIR `enum_payload` instruction: semantics, verifier rule, lowering and test. |
| [SIR closure_new agent](ir-closure_new-agent.md) | SIR closure_new agent | Owns the SIR `closure_new` instruction: semantics, verifier rule, lowering and test. |
| [SIR closure_call agent](ir-closure_call-agent.md) | SIR closure_call agent | Owns the SIR `closure_call` instruction: semantics, verifier rule, lowering and test. |
| [SIR box agent](ir-box-agent.md) | SIR box agent | Owns the SIR `box` instruction: semantics, verifier rule, lowering and test. |
| [SIR unbox agent](ir-unbox-agent.md) | SIR unbox agent | Owns the SIR `unbox` instruction: semantics, verifier rule, lowering and test. |
| [SIR try_start agent](ir-try_start-agent.md) | SIR try_start agent | Owns the SIR `try_start` instruction: semantics, verifier rule, lowering and test. |
| [SIR try_end agent](ir-try_end-agent.md) | SIR try_end agent | Owns the SIR `try_end` instruction: semantics, verifier rule, lowering and test. |
| [SIR throw agent](ir-throw-agent.md) | SIR throw agent | Owns the SIR `throw` instruction: semantics, verifier rule, lowering and test. |
| [SIR catch_tag agent](ir-catch_tag-agent.md) | SIR catch_tag agent | Owns the SIR `catch_tag` instruction: semantics, verifier rule, lowering and test. |
| [SIR panic agent](ir-panic-agent.md) | SIR panic agent | Owns the SIR `panic` instruction: semantics, verifier rule, lowering and test. |
| [SIR assert agent](ir-assert-agent.md) | SIR assert agent | Owns the SIR `assert` instruction: semantics, verifier rule, lowering and test. |
| [SIR spawn agent](ir-spawn-agent.md) | SIR spawn agent | Owns the SIR `spawn` instruction: semantics, verifier rule, lowering and test. |
| [SIR await agent](ir-await-agent.md) | SIR await agent | Owns the SIR `await` instruction: semantics, verifier rule, lowering and test. |
| [SIR channel_new agent](ir-channel_new-agent.md) | SIR channel_new agent | Owns the SIR `channel_new` instruction: semantics, verifier rule, lowering and test. |
| [SIR channel_send agent](ir-channel_send-agent.md) | SIR channel_send agent | Owns the SIR `channel_send` instruction: semantics, verifier rule, lowering and test. |
| [SIR channel_recv agent](ir-channel_recv-agent.md) | SIR channel_recv agent | Owns the SIR `channel_recv` instruction: semantics, verifier rule, lowering and test. |
| [SIR mutex_lock agent](ir-mutex_lock-agent.md) | SIR mutex_lock agent | Owns the SIR `mutex_lock` instruction: semantics, verifier rule, lowering and test. |
| [SIR mutex_unlock agent](ir-mutex_unlock-agent.md) | SIR mutex_unlock agent | Owns the SIR `mutex_unlock` instruction: semantics, verifier rule, lowering and test. |
| [SIR atomic_rmw agent](ir-atomic_rmw-agent.md) | SIR atomic_rmw agent | Owns the SIR `atomic_rmw` instruction: semantics, verifier rule, lowering and test. |
| [SIR effect_op agent](ir-effect_op-agent.md) | SIR effect_op agent | Owns the SIR `effect_op` instruction: semantics, verifier rule, lowering and test. |
| [SIR handler_install agent](ir-handler_install-agent.md) | SIR handler_install agent | Owns the SIR `handler_install` instruction: semantics, verifier rule, lowering and test. |
| [SIR drop agent](ir-drop-agent.md) | SIR drop agent | Owns the SIR `drop` instruction: semantics, verifier rule, lowering and test. |
| [SIR defer_push agent](ir-defer_push-agent.md) | SIR defer_push agent | Owns the SIR `defer_push` instruction: semantics, verifier rule, lowering and test. |
| [SIR llm_call agent](ir-llm_call-agent.md) | SIR llm_call agent | Owns the SIR `llm_call` instruction: semantics, verifier rule, lowering and test. |
| [SIR tool_call agent](ir-tool_call-agent.md) | SIR tool_call agent | Owns the SIR `tool_call` instruction: semantics, verifier rule, lowering and test. |
| [SIR handoff agent](ir-handoff-agent.md) | SIR handoff agent | Owns the SIR `handoff` instruction: semantics, verifier rule, lowering and test. |
| [SIR budget_check agent](ir-budget_check-agent.md) | SIR budget_check agent | Owns the SIR `budget_check` instruction: semantics, verifier rule, lowering and test. |
| [SIR trace_span agent](ir-trace_span-agent.md) | SIR trace_span agent | Owns the SIR `trace_span` instruction: semantics, verifier rule, lowering and test. |
| [Constant folding agent](opt-constant-folding-agent.md) | Constant folding agent | Owns the constant folding optimisation and its guard rail. |
| [Copy propagation agent](opt-copy-propagation-agent.md) | Copy propagation agent | Owns the copy propagation optimisation and its guard rail. |
| [Dead code elimination agent](opt-dce-agent.md) | Dead code elimination agent | Owns the dead code elimination optimisation and its guard rail. |
| [Common subexpression elimination agent](opt-cse-agent.md) | Common subexpression elimination agent | Owns the common subexpression elimination optimisation and its guard rail. |
| [Function inlining agent](opt-inlining-agent.md) | Function inlining agent | Owns the function inlining optimisation and its guard rail. |
| [Tail call to loop agent](opt-tail-call-loop-agent.md) | Tail call to loop agent | Owns the tail call to loop optimisation and its guard rail. |
| [Loop-invariant hoisting agent](opt-loop-invariant-hoist-agent.md) | Loop-invariant hoisting agent | Owns the loop-invariant hoisting optimisation and its guard rail. |
| [Loop unrolling agent](opt-loop-unroll-agent.md) | Loop unrolling agent | Owns the loop unrolling optimisation and its guard rail. |
| [Escape analysis agent](opt-escape-analysis-agent.md) | Escape analysis agent | Owns the escape analysis optimisation and its guard rail. |
| [Strength reduction agent](opt-strength-reduction-agent.md) | Strength reduction agent | Owns the strength reduction optimisation and its guard rail. |
| [Bounds check elision agent](opt-bounds-check-elision-agent.md) | Bounds check elision agent | Owns the bounds check elision optimisation and its guard rail. |
| [Devirtualisation agent](opt-devirtualisation-agent.md) | Devirtualisation agent | Owns the devirtualisation optimisation and its guard rail. |
| [String builder fusion agent](opt-string-builder-fusion-agent.md) | String builder fusion agent | Owns the string builder fusion optimisation and its guard rail. |
| [Closure specialisation agent](opt-closure-specialisation-agent.md) | Closure specialisation agent | Owns the closure specialisation optimisation and its guard rail. |
| [Match decision tree agent](opt-match-decision-tree-agent.md) | Match decision tree agent | Owns the match decision tree optimisation and its guard rail. |
| [Enum tag specialisation agent](opt-tag-specialisation-agent.md) | Enum tag specialisation agent | Owns the enum tag specialisation optimisation and its guard rail. |
| [Scalar replacement of aggregates agent](opt-sroa-agent.md) | Scalar replacement of aggregates agent | Owns the scalar replacement of aggregates optimisation and its guard rail. |
| [Memoise pure functions agent](opt-memoise-pure-agent.md) | Memoise pure functions agent | Owns the memoise pure functions optimisation and its guard rail. |
| [Comptime unrolling agent](opt-comptime-unroll-agent.md) | Comptime unrolling agent | Owns the comptime unrolling optimisation and its guard rail. |
| [Effect handler inlining agent](opt-effect-handler-inline-agent.md) | Effect handler inlining agent | Owns the effect handler inlining optimisation and its guard rail. |
| [Dead import removal agent](opt-dead-import-removal-agent.md) | Dead import removal agent | Owns the dead import removal optimisation and its guard rail. |
| [JSON shape specialisation agent](opt-json-shape-specialise-agent.md) | JSON shape specialisation agent | Owns the json shape specialisation optimisation and its guard rail. |
| [Crypto constant folding agent](opt-crypto-constant-fold-agent.md) | Crypto constant folding agent | Owns the crypto constant folding optimisation and its guard rail. |
| [Prompt deduplication agent](opt-agent-prompt-dedup-agent.md) | Prompt deduplication agent | Owns the prompt deduplication optimisation and its guard rail. |
| [Token budget trimming agent](opt-token-budget-trim-agent.md) | Token budget trimming agent | Owns the token budget trimming optimisation and its guard rail. |
| [std.core agent](std-core-agent.md) | std.core agent | Owns the std.core module: API, effects, errors and its cross-target tests. |
| [std.collections agent](std-collections-agent.md) | std.collections agent | Owns the std.collections module: API, effects, errors and its cross-target tests. |
| [std.string agent](std-string-agent.md) | std.string agent | Owns the std.string module: API, effects, errors and its cross-target tests. |
| [std.text agent](std-text-agent.md) | std.text agent | Owns the std.text module: API, effects, errors and its cross-target tests. |
| [std.math agent](std-math-agent.md) | std.math agent | Owns the std.math module: API, effects, errors and its cross-target tests. |
| [std.num agent](std-num-agent.md) | std.num agent | Owns the std.num module: API, effects, errors and its cross-target tests. |
| [std.money agent](std-money-agent.md) | std.money agent | Owns the std.money module: API, effects, errors and its cross-target tests. |
| [std.json agent](std-json-agent.md) | std.json agent | Owns the std.json module: API, effects, errors and its cross-target tests. |
| [std.toml agent](std-toml-agent.md) | std.toml agent | Owns the std.toml module: API, effects, errors and its cross-target tests. |
| [std.yaml agent](std-yaml-agent.md) | std.yaml agent | Owns the std.yaml module: API, effects, errors and its cross-target tests. |
| [std.csv agent](std-csv-agent.md) | std.csv agent | Owns the std.csv module: API, effects, errors and its cross-target tests. |
| [std.regex agent](std-regex-agent.md) | std.regex agent | Owns the std.regex module: API, effects, errors and its cross-target tests. |
| [std.datetime agent](std-datetime-agent.md) | std.datetime agent | Owns the std.datetime module: API, effects, errors and its cross-target tests. |
| [std.uuid agent](std-uuid-agent.md) | std.uuid agent | Owns the std.uuid module: API, effects, errors and its cross-target tests. |
| [std.crypto agent](std-crypto-agent.md) | std.crypto agent | Owns the std.crypto module: API, effects, errors and its cross-target tests. |
| [std.encoding agent](std-encoding-agent.md) | std.encoding agent | Owns the std.encoding module: API, effects, errors and its cross-target tests. |
| [std.fs agent](std-fs-agent.md) | std.fs agent | Owns the std.fs module: API, effects, errors and its cross-target tests. |
| [std.path agent](std-path-agent.md) | std.path agent | Owns the std.path module: API, effects, errors and its cross-target tests. |
| [std.io agent](std-io-agent.md) | std.io agent | Owns the std.io module: API, effects, errors and its cross-target tests. |
| [std.os agent](std-os-agent.md) | std.os agent | Owns the std.os module: API, effects, errors and its cross-target tests. |
| [std.process agent](std-process-agent.md) | std.process agent | Owns the std.process module: API, effects, errors and its cross-target tests. |
| [std.net agent](std-net-agent.md) | std.net agent | Owns the std.net module: API, effects, errors and its cross-target tests. |
| [std.http agent](std-http-agent.md) | std.http agent | Owns the std.http module: API, effects, errors and its cross-target tests. |
| [std.url agent](std-url-agent.md) | std.url agent | Owns the std.url module: API, effects, errors and its cross-target tests. |
| [std.ws agent](std-ws-agent.md) | std.ws agent | Owns the std.ws module: API, effects, errors and its cross-target tests. |
| [std.db agent](std-db-agent.md) | std.db agent | Owns the std.db module: API, effects, errors and its cross-target tests. |
| [std.sql agent](std-sql-agent.md) | std.sql agent | Owns the std.sql module: API, effects, errors and its cross-target tests. |
| [std.sqlite agent](std-sqlite-agent.md) | std.sqlite agent | Owns the std.sqlite module: API, effects, errors and its cross-target tests. |
| [std.postgres agent](std-postgres-agent.md) | std.postgres agent | Owns the std.postgres module: API, effects, errors and its cross-target tests. |
| [std.redis agent](std-redis-agent.md) | std.redis agent | Owns the std.redis module: API, effects, errors and its cross-target tests. |
| [std.cache agent](std-cache-agent.md) | std.cache agent | Owns the std.cache module: API, effects, errors and its cross-target tests. |
| [std.log agent](std-log-agent.md) | std.log agent | Owns the std.log module: API, effects, errors and its cross-target tests. |
| [std.metrics agent](std-metrics-agent.md) | std.metrics agent | Owns the std.metrics module: API, effects, errors and its cross-target tests. |
| [std.trace agent](std-trace-agent.md) | std.trace agent | Owns the std.trace module: API, effects, errors and its cross-target tests. |
| [std.error agent](std-error-agent.md) | std.error agent | Owns the std.error module: API, effects, errors and its cross-target tests. |
| [std.iter agent](std-iter-agent.md) | std.iter agent | Owns the std.iter module: API, effects, errors and its cross-target tests. |
| [std.sort agent](std-sort-agent.md) | std.sort agent | Owns the std.sort module: API, effects, errors and its cross-target tests. |
| [std.hash agent](std-hash-agent.md) | std.hash agent | Owns the std.hash module: API, effects, errors and its cross-target tests. |
| [std.fmt agent](std-fmt-agent.md) | std.fmt agent | Owns the std.fmt module: API, effects, errors and its cross-target tests. |
| [std.rand agent](std-rand-agent.md) | std.rand agent | Owns the std.rand module: API, effects, errors and its cross-target tests. |
| [std.time agent](std-time-agent.md) | std.time agent | Owns the std.time module: API, effects, errors and its cross-target tests. |
| [std.sync agent](std-sync-agent.md) | std.sync agent | Owns the std.sync module: API, effects, errors and its cross-target tests. |
| [std.async agent](std-async-agent.md) | std.async agent | Owns the std.async module: API, effects, errors and its cross-target tests. |
| [std.serde agent](std-serde-agent.md) | std.serde agent | Owns the std.serde module: API, effects, errors and its cross-target tests. |
| [std.test agent](std-test-agent.md) | std.test agent | Owns the std.test module: API, effects, errors and its cross-target tests. |
| [std.prop agent](std-prop-agent.md) | std.prop agent | Owns the std.prop module: API, effects, errors and its cross-target tests. |
| [std.mock agent](std-mock-agent.md) | std.mock agent | Owns the std.mock module: API, effects, errors and its cross-target tests. |
| [std.ffi agent](std-ffi-agent.md) | std.ffi agent | Owns the std.ffi module: API, effects, errors and its cross-target tests. |
| [std.wasm agent](std-wasm-agent.md) | std.wasm agent | Owns the std.wasm module: API, effects, errors and its cross-target tests. |
| [std.js agent](std-js-agent.md) | std.js agent | Owns the std.js module: API, effects, errors and its cross-target tests. |
| [std.py agent](std-py-agent.md) | std.py agent | Owns the std.py module: API, effects, errors and its cross-target tests. |
| [std.java agent](std-java-agent.md) | std.java agent | Owns the std.java module: API, effects, errors and its cross-target tests. |
| [std.agent agent](std-agent-agent.md) | std.agent agent | Owns the std.agent module: API, effects, errors and its cross-target tests. |
| [std.llm agent](std-llm-agent.md) | std.llm agent | Owns the std.llm module: API, effects, errors and its cross-target tests. |
| [std.prompt agent](std-prompt-agent.md) | std.prompt agent | Owns the std.prompt module: API, effects, errors and its cross-target tests. |
| [std.context agent](std-context-agent.md) | std.context agent | Owns the std.context module: API, effects, errors and its cross-target tests. |
| [std.memory agent](std-memory-agent.md) | std.memory agent | Owns the std.memory module: API, effects, errors and its cross-target tests. |
| [std.eval agent](std-eval-agent.md) | std.eval agent | Owns the std.eval module: API, effects, errors and its cross-target tests. |
| [std.policy agent](std-policy-agent.md) | std.policy agent | Owns the std.policy module: API, effects, errors and its cross-target tests. |
| [std.diff agent](std-diff-agent.md) | std.diff agent | Owns the std.diff module: API, effects, errors and its cross-target tests. |
| [std.glob agent](std-glob-agent.md) | std.glob agent | Owns the std.glob module: API, effects, errors and its cross-target tests. |
| [std.semver agent](std-semver-agent.md) | std.semver agent | Owns the std.semver module: API, effects, errors and its cross-target tests. |
| [std.cli agent](std-cli-agent.md) | std.cli agent | Owns the std.cli module: API, effects, errors and its cross-target tests. |
| [JavaScript (ES2022) backend backend agent](backend-js-agent.md) | JavaScript (ES2022) backend backend agent | Owns the js backend: lowering, emitter, shim and conformance. |
| [js conformance agent](conform-js-agent.md) | js conformance agent | Runs the shared corpus on the js target and files every divergence as a minimal repro. |
| [TypeScript backend backend agent](backend-ts-agent.md) | TypeScript backend backend agent | Owns the ts backend: lowering, emitter, shim and conformance. |
| [ts conformance agent](conform-ts-agent.md) | ts conformance agent | Runs the shared corpus on the ts target and files every divergence as a minimal repro. |
| [Python 3.12 backend backend agent](backend-py-agent.md) | Python 3.12 backend backend agent | Owns the py backend: lowering, emitter, shim and conformance. |
| [py conformance agent](conform-py-agent.md) | py conformance agent | Runs the shared corpus on the py target and files every divergence as a minimal repro. |
| [Java 21 backend backend agent](backend-java-agent.md) | Java 21 backend backend agent | Owns the java backend: lowering, emitter, shim and conformance. |
| [java conformance agent](conform-java-agent.md) | java conformance agent | Runs the shared corpus on the java target and files every divergence as a minimal repro. |
| [Go 1.22 backend backend agent](backend-go-agent.md) | Go 1.22 backend backend agent | Owns the go backend: lowering, emitter, shim and conformance. |
| [go conformance agent](conform-go-agent.md) | go conformance agent | Runs the shared corpus on the go target and files every divergence as a minimal repro. |
| [Rust 1.80 backend backend agent](backend-rust-agent.md) | Rust 1.80 backend backend agent | Owns the rust backend: lowering, emitter, shim and conformance. |
| [rust conformance agent](conform-rust-agent.md) | rust conformance agent | Runs the shared corpus on the rust target and files every divergence as a minimal repro. |
| [C# 12 backend backend agent](backend-csharp-agent.md) | C# 12 backend backend agent | Owns the csharp backend: lowering, emitter, shim and conformance. |
| [csharp conformance agent](conform-csharp-agent.md) | csharp conformance agent | Runs the shared corpus on the csharp target and files every divergence as a minimal repro. |
| [C++20 backend backend agent](backend-cpp-agent.md) | C++20 backend backend agent | Owns the cpp backend: lowering, emitter, shim and conformance. |
| [cpp conformance agent](conform-cpp-agent.md) | cpp conformance agent | Runs the shared corpus on the cpp target and files every divergence as a minimal repro. |
| [Swift 5.10 backend backend agent](backend-swift-agent.md) | Swift 5.10 backend backend agent | Owns the swift backend: lowering, emitter, shim and conformance. |
| [swift conformance agent](conform-swift-agent.md) | swift conformance agent | Runs the shared corpus on the swift target and files every divergence as a minimal repro. |
| [Kotlin 1.9 backend backend agent](backend-kotlin-agent.md) | Kotlin 1.9 backend backend agent | Owns the kotlin backend: lowering, emitter, shim and conformance. |
| [kotlin conformance agent](conform-kotlin-agent.md) | kotlin conformance agent | Runs the shared corpus on the kotlin target and files every divergence as a minimal repro. |
| [PHP 8.3 backend backend agent](backend-php-agent.md) | PHP 8.3 backend backend agent | Owns the php backend: lowering, emitter, shim and conformance. |
| [php conformance agent](conform-php-agent.md) | php conformance agent | Runs the shared corpus on the php target and files every divergence as a minimal repro. |
| [Ruby 3.3 backend backend agent](backend-ruby-agent.md) | Ruby 3.3 backend backend agent | Owns the ruby backend: lowering, emitter, shim and conformance. |
| [ruby conformance agent](conform-ruby-agent.md) | ruby conformance agent | Runs the shared corpus on the ruby target and files every divergence as a minimal repro. |
| [Lua 5.4 backend backend agent](backend-lua-agent.md) | Lua 5.4 backend backend agent | Owns the lua backend: lowering, emitter, shim and conformance. |
| [lua conformance agent](conform-lua-agent.md) | lua conformance agent | Runs the shared corpus on the lua target and files every divergence as a minimal repro. |
| [SQL backend backend agent](backend-sql-agent.md) | SQL backend backend agent | Owns the sql backend: lowering, emitter, shim and conformance. |
| [sql conformance agent](conform-sql-agent.md) | sql conformance agent | Runs the shared corpus on the sql target and files every divergence as a minimal repro. |
| [WebAssembly backend backend agent](backend-wasm-agent.md) | WebAssembly backend backend agent | Owns the wasm backend: lowering, emitter, shim and conformance. |
| [wasm conformance agent](conform-wasm-agent.md) | wasm conformance agent | Runs the shared corpus on the wasm target and files every divergence as a minimal repro. |
| [Dart 3 backend backend agent](backend-dart-agent.md) | Dart 3 backend backend agent | Owns the dart backend: lowering, emitter, shim and conformance. |
| [dart conformance agent](conform-dart-agent.md) | dart conformance agent | Runs the shared corpus on the dart target and files every divergence as a minimal repro. |
| [Zig 0.13 backend backend agent](backend-zig-agent.md) | Zig 0.13 backend backend agent | Owns the zig backend: lowering, emitter, shim and conformance. |
| [zig conformance agent](conform-zig-agent.md) | zig conformance agent | Runs the shared corpus on the zig target and files every divergence as a minimal repro. |
| [SwiftUI UI target backend agent](backend-swiftui-agent.md) | SwiftUI UI target backend agent | Owns the swiftui backend: lowering, emitter, shim and conformance. |
| [swiftui conformance agent](conform-swiftui-agent.md) | swiftui conformance agent | Runs the shared corpus on the swiftui target and files every divergence as a minimal repro. |
| [js runtime shim agent](shim-js-agent.md) | js runtime shim agent | Owns the js runtime shim: Result, Option, collections, effects. |
| [py runtime shim agent](shim-py-agent.md) | py runtime shim agent | Owns the py runtime shim: Result, Option, collections, effects. |
| [java runtime shim agent](shim-java-agent.md) | java runtime shim agent | Owns the java runtime shim: Result, Option, collections, effects. |
| [go runtime shim agent](shim-go-agent.md) | go runtime shim agent | Owns the go runtime shim: Result, Option, collections, effects. |
| [rust runtime shim agent](shim-rust-agent.md) | rust runtime shim agent | Owns the rust runtime shim: Result, Option, collections, effects. |
| [E1001 diagnostic agent](diag-e1001-agent.md) | E1001 diagnostic agent | Owns the E1001 page, its message text, its fix and its golden test. |
| [E1002 diagnostic agent](diag-e1002-agent.md) | E1002 diagnostic agent | Owns the E1002 page, its message text, its fix and its golden test. |
| [E1003 diagnostic agent](diag-e1003-agent.md) | E1003 diagnostic agent | Owns the E1003 page, its message text, its fix and its golden test. |
| [E1004 diagnostic agent](diag-e1004-agent.md) | E1004 diagnostic agent | Owns the E1004 page, its message text, its fix and its golden test. |
| [E1005 diagnostic agent](diag-e1005-agent.md) | E1005 diagnostic agent | Owns the E1005 page, its message text, its fix and its golden test. |
| [E1006 diagnostic agent](diag-e1006-agent.md) | E1006 diagnostic agent | Owns the E1006 page, its message text, its fix and its golden test. |
| [E1007 diagnostic agent](diag-e1007-agent.md) | E1007 diagnostic agent | Owns the E1007 page, its message text, its fix and its golden test. |
| [E1008 diagnostic agent](diag-e1008-agent.md) | E1008 diagnostic agent | Owns the E1008 page, its message text, its fix and its golden test. |
| [E1009 diagnostic agent](diag-e1009-agent.md) | E1009 diagnostic agent | Owns the E1009 page, its message text, its fix and its golden test. |
| [E1010 diagnostic agent](diag-e1010-agent.md) | E1010 diagnostic agent | Owns the E1010 page, its message text, its fix and its golden test. |
| [E1011 diagnostic agent](diag-e1011-agent.md) | E1011 diagnostic agent | Owns the E1011 page, its message text, its fix and its golden test. |
| [E1012 diagnostic agent](diag-e1012-agent.md) | E1012 diagnostic agent | Owns the E1012 page, its message text, its fix and its golden test. |
| [E1013 diagnostic agent](diag-e1013-agent.md) | E1013 diagnostic agent | Owns the E1013 page, its message text, its fix and its golden test. |
| [E1014 diagnostic agent](diag-e1014-agent.md) | E1014 diagnostic agent | Owns the E1014 page, its message text, its fix and its golden test. |
| [E1015 diagnostic agent](diag-e1015-agent.md) | E1015 diagnostic agent | Owns the E1015 page, its message text, its fix and its golden test. |
| [E1016 diagnostic agent](diag-e1016-agent.md) | E1016 diagnostic agent | Owns the E1016 page, its message text, its fix and its golden test. |
| [E1017 diagnostic agent](diag-e1017-agent.md) | E1017 diagnostic agent | Owns the E1017 page, its message text, its fix and its golden test. |
| [E1018 diagnostic agent](diag-e1018-agent.md) | E1018 diagnostic agent | Owns the E1018 page, its message text, its fix and its golden test. |
| [E1019 diagnostic agent](diag-e1019-agent.md) | E1019 diagnostic agent | Owns the E1019 page, its message text, its fix and its golden test. |
| [E1020 diagnostic agent](diag-e1020-agent.md) | E1020 diagnostic agent | Owns the E1020 page, its message text, its fix and its golden test. |
| [E1021 diagnostic agent](diag-e1021-agent.md) | E1021 diagnostic agent | Owns the E1021 page, its message text, its fix and its golden test. |
| [E1022 diagnostic agent](diag-e1022-agent.md) | E1022 diagnostic agent | Owns the E1022 page, its message text, its fix and its golden test. |
| [E1023 diagnostic agent](diag-e1023-agent.md) | E1023 diagnostic agent | Owns the E1023 page, its message text, its fix and its golden test. |
| [E1024 diagnostic agent](diag-e1024-agent.md) | E1024 diagnostic agent | Owns the E1024 page, its message text, its fix and its golden test. |
| [E1025 diagnostic agent](diag-e1025-agent.md) | E1025 diagnostic agent | Owns the E1025 page, its message text, its fix and its golden test. |
| [E1026 diagnostic agent](diag-e1026-agent.md) | E1026 diagnostic agent | Owns the E1026 page, its message text, its fix and its golden test. |
| [E1027 diagnostic agent](diag-e1027-agent.md) | E1027 diagnostic agent | Owns the E1027 page, its message text, its fix and its golden test. |
| [E1028 diagnostic agent](diag-e1028-agent.md) | E1028 diagnostic agent | Owns the E1028 page, its message text, its fix and its golden test. |
| [E1029 diagnostic agent](diag-e1029-agent.md) | E1029 diagnostic agent | Owns the E1029 page, its message text, its fix and its golden test. |
| [E1030 diagnostic agent](diag-e1030-agent.md) | E1030 diagnostic agent | Owns the E1030 page, its message text, its fix and its golden test. |
| [E2001 diagnostic agent](diag-e2001-agent.md) | E2001 diagnostic agent | Owns the E2001 page, its message text, its fix and its golden test. |
| [E2002 diagnostic agent](diag-e2002-agent.md) | E2002 diagnostic agent | Owns the E2002 page, its message text, its fix and its golden test. |
| [E2003 diagnostic agent](diag-e2003-agent.md) | E2003 diagnostic agent | Owns the E2003 page, its message text, its fix and its golden test. |
| [E2004 diagnostic agent](diag-e2004-agent.md) | E2004 diagnostic agent | Owns the E2004 page, its message text, its fix and its golden test. |
| [E2005 diagnostic agent](diag-e2005-agent.md) | E2005 diagnostic agent | Owns the E2005 page, its message text, its fix and its golden test. |
| [E2006 diagnostic agent](diag-e2006-agent.md) | E2006 diagnostic agent | Owns the E2006 page, its message text, its fix and its golden test. |
| [E2007 diagnostic agent](diag-e2007-agent.md) | E2007 diagnostic agent | Owns the E2007 page, its message text, its fix and its golden test. |
| [E2008 diagnostic agent](diag-e2008-agent.md) | E2008 diagnostic agent | Owns the E2008 page, its message text, its fix and its golden test. |
| [E2009 diagnostic agent](diag-e2009-agent.md) | E2009 diagnostic agent | Owns the E2009 page, its message text, its fix and its golden test. |
| [E2010 diagnostic agent](diag-e2010-agent.md) | E2010 diagnostic agent | Owns the E2010 page, its message text, its fix and its golden test. |
| [E2011 diagnostic agent](diag-e2011-agent.md) | E2011 diagnostic agent | Owns the E2011 page, its message text, its fix and its golden test. |
| [E2012 diagnostic agent](diag-e2012-agent.md) | E2012 diagnostic agent | Owns the E2012 page, its message text, its fix and its golden test. |
| [E2013 diagnostic agent](diag-e2013-agent.md) | E2013 diagnostic agent | Owns the E2013 page, its message text, its fix and its golden test. |
| [E2014 diagnostic agent](diag-e2014-agent.md) | E2014 diagnostic agent | Owns the E2014 page, its message text, its fix and its golden test. |
| [E2015 diagnostic agent](diag-e2015-agent.md) | E2015 diagnostic agent | Owns the E2015 page, its message text, its fix and its golden test. |
| [E2016 diagnostic agent](diag-e2016-agent.md) | E2016 diagnostic agent | Owns the E2016 page, its message text, its fix and its golden test. |
| [E2017 diagnostic agent](diag-e2017-agent.md) | E2017 diagnostic agent | Owns the E2017 page, its message text, its fix and its golden test. |
| [E2018 diagnostic agent](diag-e2018-agent.md) | E2018 diagnostic agent | Owns the E2018 page, its message text, its fix and its golden test. |
| [E2019 diagnostic agent](diag-e2019-agent.md) | E2019 diagnostic agent | Owns the E2019 page, its message text, its fix and its golden test. |
| [E2020 diagnostic agent](diag-e2020-agent.md) | E2020 diagnostic agent | Owns the E2020 page, its message text, its fix and its golden test. |
| [E2021 diagnostic agent](diag-e2021-agent.md) | E2021 diagnostic agent | Owns the E2021 page, its message text, its fix and its golden test. |
| [E2022 diagnostic agent](diag-e2022-agent.md) | E2022 diagnostic agent | Owns the E2022 page, its message text, its fix and its golden test. |
| [E2023 diagnostic agent](diag-e2023-agent.md) | E2023 diagnostic agent | Owns the E2023 page, its message text, its fix and its golden test. |
| [E2024 diagnostic agent](diag-e2024-agent.md) | E2024 diagnostic agent | Owns the E2024 page, its message text, its fix and its golden test. |
| [E2025 diagnostic agent](diag-e2025-agent.md) | E2025 diagnostic agent | Owns the E2025 page, its message text, its fix and its golden test. |
| [E2026 diagnostic agent](diag-e2026-agent.md) | E2026 diagnostic agent | Owns the E2026 page, its message text, its fix and its golden test. |
| [E2027 diagnostic agent](diag-e2027-agent.md) | E2027 diagnostic agent | Owns the E2027 page, its message text, its fix and its golden test. |
| [E2028 diagnostic agent](diag-e2028-agent.md) | E2028 diagnostic agent | Owns the E2028 page, its message text, its fix and its golden test. |
| [E2029 diagnostic agent](diag-e2029-agent.md) | E2029 diagnostic agent | Owns the E2029 page, its message text, its fix and its golden test. |
| [E2030 diagnostic agent](diag-e2030-agent.md) | E2030 diagnostic agent | Owns the E2030 page, its message text, its fix and its golden test. |
| [E2031 diagnostic agent](diag-e2031-agent.md) | E2031 diagnostic agent | Owns the E2031 page, its message text, its fix and its golden test. |
| [E2032 diagnostic agent](diag-e2032-agent.md) | E2032 diagnostic agent | Owns the E2032 page, its message text, its fix and its golden test. |
| [E2033 diagnostic agent](diag-e2033-agent.md) | E2033 diagnostic agent | Owns the E2033 page, its message text, its fix and its golden test. |
| [E2034 diagnostic agent](diag-e2034-agent.md) | E2034 diagnostic agent | Owns the E2034 page, its message text, its fix and its golden test. |
| [E2035 diagnostic agent](diag-e2035-agent.md) | E2035 diagnostic agent | Owns the E2035 page, its message text, its fix and its golden test. |
| [E2036 diagnostic agent](diag-e2036-agent.md) | E2036 diagnostic agent | Owns the E2036 page, its message text, its fix and its golden test. |
| [E2037 diagnostic agent](diag-e2037-agent.md) | E2037 diagnostic agent | Owns the E2037 page, its message text, its fix and its golden test. |
| [E2038 diagnostic agent](diag-e2038-agent.md) | E2038 diagnostic agent | Owns the E2038 page, its message text, its fix and its golden test. |
| [E2039 diagnostic agent](diag-e2039-agent.md) | E2039 diagnostic agent | Owns the E2039 page, its message text, its fix and its golden test. |
| [E2040 diagnostic agent](diag-e2040-agent.md) | E2040 diagnostic agent | Owns the E2040 page, its message text, its fix and its golden test. |
| [E3001 diagnostic agent](diag-e3001-agent.md) | E3001 diagnostic agent | Owns the E3001 page, its message text, its fix and its golden test. |
| [E3002 diagnostic agent](diag-e3002-agent.md) | E3002 diagnostic agent | Owns the E3002 page, its message text, its fix and its golden test. |
| [E3003 diagnostic agent](diag-e3003-agent.md) | E3003 diagnostic agent | Owns the E3003 page, its message text, its fix and its golden test. |
| [E3004 diagnostic agent](diag-e3004-agent.md) | E3004 diagnostic agent | Owns the E3004 page, its message text, its fix and its golden test. |
| [E3005 diagnostic agent](diag-e3005-agent.md) | E3005 diagnostic agent | Owns the E3005 page, its message text, its fix and its golden test. |
| [E3006 diagnostic agent](diag-e3006-agent.md) | E3006 diagnostic agent | Owns the E3006 page, its message text, its fix and its golden test. |
| [E3007 diagnostic agent](diag-e3007-agent.md) | E3007 diagnostic agent | Owns the E3007 page, its message text, its fix and its golden test. |
| [E3008 diagnostic agent](diag-e3008-agent.md) | E3008 diagnostic agent | Owns the E3008 page, its message text, its fix and its golden test. |
| [E3009 diagnostic agent](diag-e3009-agent.md) | E3009 diagnostic agent | Owns the E3009 page, its message text, its fix and its golden test. |
| [E3010 diagnostic agent](diag-e3010-agent.md) | E3010 diagnostic agent | Owns the E3010 page, its message text, its fix and its golden test. |
| [E3011 diagnostic agent](diag-e3011-agent.md) | E3011 diagnostic agent | Owns the E3011 page, its message text, its fix and its golden test. |
| [E3012 diagnostic agent](diag-e3012-agent.md) | E3012 diagnostic agent | Owns the E3012 page, its message text, its fix and its golden test. |
| [E3013 diagnostic agent](diag-e3013-agent.md) | E3013 diagnostic agent | Owns the E3013 page, its message text, its fix and its golden test. |
| [E3014 diagnostic agent](diag-e3014-agent.md) | E3014 diagnostic agent | Owns the E3014 page, its message text, its fix and its golden test. |
| [E3015 diagnostic agent](diag-e3015-agent.md) | E3015 diagnostic agent | Owns the E3015 page, its message text, its fix and its golden test. |
| [E3016 diagnostic agent](diag-e3016-agent.md) | E3016 diagnostic agent | Owns the E3016 page, its message text, its fix and its golden test. |
| [E3017 diagnostic agent](diag-e3017-agent.md) | E3017 diagnostic agent | Owns the E3017 page, its message text, its fix and its golden test. |
| [E3018 diagnostic agent](diag-e3018-agent.md) | E3018 diagnostic agent | Owns the E3018 page, its message text, its fix and its golden test. |
| [E3019 diagnostic agent](diag-e3019-agent.md) | E3019 diagnostic agent | Owns the E3019 page, its message text, its fix and its golden test. |
| [E3020 diagnostic agent](diag-e3020-agent.md) | E3020 diagnostic agent | Owns the E3020 page, its message text, its fix and its golden test. |
| [E3021 diagnostic agent](diag-e3021-agent.md) | E3021 diagnostic agent | Owns the E3021 page, its message text, its fix and its golden test. |
| [E3022 diagnostic agent](diag-e3022-agent.md) | E3022 diagnostic agent | Owns the E3022 page, its message text, its fix and its golden test. |
| [E3023 diagnostic agent](diag-e3023-agent.md) | E3023 diagnostic agent | Owns the E3023 page, its message text, its fix and its golden test. |
| [E3024 diagnostic agent](diag-e3024-agent.md) | E3024 diagnostic agent | Owns the E3024 page, its message text, its fix and its golden test. |
| [E3025 diagnostic agent](diag-e3025-agent.md) | E3025 diagnostic agent | Owns the E3025 page, its message text, its fix and its golden test. |
| [E4001 diagnostic agent](diag-e4001-agent.md) | E4001 diagnostic agent | Owns the E4001 page, its message text, its fix and its golden test. |
| [E4002 diagnostic agent](diag-e4002-agent.md) | E4002 diagnostic agent | Owns the E4002 page, its message text, its fix and its golden test. |
| [E4003 diagnostic agent](diag-e4003-agent.md) | E4003 diagnostic agent | Owns the E4003 page, its message text, its fix and its golden test. |
| [E4004 diagnostic agent](diag-e4004-agent.md) | E4004 diagnostic agent | Owns the E4004 page, its message text, its fix and its golden test. |
| [E4005 diagnostic agent](diag-e4005-agent.md) | E4005 diagnostic agent | Owns the E4005 page, its message text, its fix and its golden test. |
| [E4006 diagnostic agent](diag-e4006-agent.md) | E4006 diagnostic agent | Owns the E4006 page, its message text, its fix and its golden test. |
| [E4007 diagnostic agent](diag-e4007-agent.md) | E4007 diagnostic agent | Owns the E4007 page, its message text, its fix and its golden test. |
| [E4008 diagnostic agent](diag-e4008-agent.md) | E4008 diagnostic agent | Owns the E4008 page, its message text, its fix and its golden test. |
| [E4009 diagnostic agent](diag-e4009-agent.md) | E4009 diagnostic agent | Owns the E4009 page, its message text, its fix and its golden test. |
| [E4010 diagnostic agent](diag-e4010-agent.md) | E4010 diagnostic agent | Owns the E4010 page, its message text, its fix and its golden test. |
| [E4011 diagnostic agent](diag-e4011-agent.md) | E4011 diagnostic agent | Owns the E4011 page, its message text, its fix and its golden test. |
| [E4012 diagnostic agent](diag-e4012-agent.md) | E4012 diagnostic agent | Owns the E4012 page, its message text, its fix and its golden test. |
| [E4013 diagnostic agent](diag-e4013-agent.md) | E4013 diagnostic agent | Owns the E4013 page, its message text, its fix and its golden test. |
| [E4014 diagnostic agent](diag-e4014-agent.md) | E4014 diagnostic agent | Owns the E4014 page, its message text, its fix and its golden test. |
| [E4015 diagnostic agent](diag-e4015-agent.md) | E4015 diagnostic agent | Owns the E4015 page, its message text, its fix and its golden test. |
| [E4016 diagnostic agent](diag-e4016-agent.md) | E4016 diagnostic agent | Owns the E4016 page, its message text, its fix and its golden test. |
| [E4017 diagnostic agent](diag-e4017-agent.md) | E4017 diagnostic agent | Owns the E4017 page, its message text, its fix and its golden test. |
| [E4018 diagnostic agent](diag-e4018-agent.md) | E4018 diagnostic agent | Owns the E4018 page, its message text, its fix and its golden test. |
| [E4019 diagnostic agent](diag-e4019-agent.md) | E4019 diagnostic agent | Owns the E4019 page, its message text, its fix and its golden test. |
| [E4020 diagnostic agent](diag-e4020-agent.md) | E4020 diagnostic agent | Owns the E4020 page, its message text, its fix and its golden test. |
| [E4021 diagnostic agent](diag-e4021-agent.md) | E4021 diagnostic agent | Owns the E4021 page, its message text, its fix and its golden test. |
| [E4022 diagnostic agent](diag-e4022-agent.md) | E4022 diagnostic agent | Owns the E4022 page, its message text, its fix and its golden test. |
| [E4023 diagnostic agent](diag-e4023-agent.md) | E4023 diagnostic agent | Owns the E4023 page, its message text, its fix and its golden test. |
| [E4024 diagnostic agent](diag-e4024-agent.md) | E4024 diagnostic agent | Owns the E4024 page, its message text, its fix and its golden test. |
| [E4025 diagnostic agent](diag-e4025-agent.md) | E4025 diagnostic agent | Owns the E4025 page, its message text, its fix and its golden test. |
| [E4026 diagnostic agent](diag-e4026-agent.md) | E4026 diagnostic agent | Owns the E4026 page, its message text, its fix and its golden test. |
| [E4027 diagnostic agent](diag-e4027-agent.md) | E4027 diagnostic agent | Owns the E4027 page, its message text, its fix and its golden test. |
| [E4028 diagnostic agent](diag-e4028-agent.md) | E4028 diagnostic agent | Owns the E4028 page, its message text, its fix and its golden test. |
| [E4029 diagnostic agent](diag-e4029-agent.md) | E4029 diagnostic agent | Owns the E4029 page, its message text, its fix and its golden test. |
| [E4030 diagnostic agent](diag-e4030-agent.md) | E4030 diagnostic agent | Owns the E4030 page, its message text, its fix and its golden test. |
| [E5001 diagnostic agent](diag-e5001-agent.md) | E5001 diagnostic agent | Owns the E5001 page, its message text, its fix and its golden test. |
| [E5002 diagnostic agent](diag-e5002-agent.md) | E5002 diagnostic agent | Owns the E5002 page, its message text, its fix and its golden test. |
| [E5003 diagnostic agent](diag-e5003-agent.md) | E5003 diagnostic agent | Owns the E5003 page, its message text, its fix and its golden test. |
| [E5004 diagnostic agent](diag-e5004-agent.md) | E5004 diagnostic agent | Owns the E5004 page, its message text, its fix and its golden test. |
| [E5005 diagnostic agent](diag-e5005-agent.md) | E5005 diagnostic agent | Owns the E5005 page, its message text, its fix and its golden test. |
| [E5006 diagnostic agent](diag-e5006-agent.md) | E5006 diagnostic agent | Owns the E5006 page, its message text, its fix and its golden test. |
| [E5007 diagnostic agent](diag-e5007-agent.md) | E5007 diagnostic agent | Owns the E5007 page, its message text, its fix and its golden test. |
| [E5008 diagnostic agent](diag-e5008-agent.md) | E5008 diagnostic agent | Owns the E5008 page, its message text, its fix and its golden test. |
| [E5009 diagnostic agent](diag-e5009-agent.md) | E5009 diagnostic agent | Owns the E5009 page, its message text, its fix and its golden test. |
| [E5010 diagnostic agent](diag-e5010-agent.md) | E5010 diagnostic agent | Owns the E5010 page, its message text, its fix and its golden test. |
| [E5011 diagnostic agent](diag-e5011-agent.md) | E5011 diagnostic agent | Owns the E5011 page, its message text, its fix and its golden test. |
| [E5012 diagnostic agent](diag-e5012-agent.md) | E5012 diagnostic agent | Owns the E5012 page, its message text, its fix and its golden test. |
| [E5013 diagnostic agent](diag-e5013-agent.md) | E5013 diagnostic agent | Owns the E5013 page, its message text, its fix and its golden test. |
| [E5014 diagnostic agent](diag-e5014-agent.md) | E5014 diagnostic agent | Owns the E5014 page, its message text, its fix and its golden test. |
| [E5015 diagnostic agent](diag-e5015-agent.md) | E5015 diagnostic agent | Owns the E5015 page, its message text, its fix and its golden test. |
| [E5016 diagnostic agent](diag-e5016-agent.md) | E5016 diagnostic agent | Owns the E5016 page, its message text, its fix and its golden test. |
| [E5017 diagnostic agent](diag-e5017-agent.md) | E5017 diagnostic agent | Owns the E5017 page, its message text, its fix and its golden test. |
| [E5018 diagnostic agent](diag-e5018-agent.md) | E5018 diagnostic agent | Owns the E5018 page, its message text, its fix and its golden test. |
| [E5019 diagnostic agent](diag-e5019-agent.md) | E5019 diagnostic agent | Owns the E5019 page, its message text, its fix and its golden test. |
| [E5020 diagnostic agent](diag-e5020-agent.md) | E5020 diagnostic agent | Owns the E5020 page, its message text, its fix and its golden test. |
| [E6001 diagnostic agent](diag-e6001-agent.md) | E6001 diagnostic agent | Owns the E6001 page, its message text, its fix and its golden test. |
| [E6002 diagnostic agent](diag-e6002-agent.md) | E6002 diagnostic agent | Owns the E6002 page, its message text, its fix and its golden test. |
| [E6003 diagnostic agent](diag-e6003-agent.md) | E6003 diagnostic agent | Owns the E6003 page, its message text, its fix and its golden test. |
| [E6004 diagnostic agent](diag-e6004-agent.md) | E6004 diagnostic agent | Owns the E6004 page, its message text, its fix and its golden test. |
| [E6005 diagnostic agent](diag-e6005-agent.md) | E6005 diagnostic agent | Owns the E6005 page, its message text, its fix and its golden test. |
| [E6006 diagnostic agent](diag-e6006-agent.md) | E6006 diagnostic agent | Owns the E6006 page, its message text, its fix and its golden test. |
| [E6007 diagnostic agent](diag-e6007-agent.md) | E6007 diagnostic agent | Owns the E6007 page, its message text, its fix and its golden test. |
| [E6008 diagnostic agent](diag-e6008-agent.md) | E6008 diagnostic agent | Owns the E6008 page, its message text, its fix and its golden test. |
| [E6009 diagnostic agent](diag-e6009-agent.md) | E6009 diagnostic agent | Owns the E6009 page, its message text, its fix and its golden test. |
| [E6010 diagnostic agent](diag-e6010-agent.md) | E6010 diagnostic agent | Owns the E6010 page, its message text, its fix and its golden test. |
| [E6011 diagnostic agent](diag-e6011-agent.md) | E6011 diagnostic agent | Owns the E6011 page, its message text, its fix and its golden test. |
| [E6012 diagnostic agent](diag-e6012-agent.md) | E6012 diagnostic agent | Owns the E6012 page, its message text, its fix and its golden test. |
| [E6013 diagnostic agent](diag-e6013-agent.md) | E6013 diagnostic agent | Owns the E6013 page, its message text, its fix and its golden test. |
| [E6014 diagnostic agent](diag-e6014-agent.md) | E6014 diagnostic agent | Owns the E6014 page, its message text, its fix and its golden test. |
| [E6015 diagnostic agent](diag-e6015-agent.md) | E6015 diagnostic agent | Owns the E6015 page, its message text, its fix and its golden test. |
| [E6016 diagnostic agent](diag-e6016-agent.md) | E6016 diagnostic agent | Owns the E6016 page, its message text, its fix and its golden test. |
| [E6017 diagnostic agent](diag-e6017-agent.md) | E6017 diagnostic agent | Owns the E6017 page, its message text, its fix and its golden test. |
| [E6018 diagnostic agent](diag-e6018-agent.md) | E6018 diagnostic agent | Owns the E6018 page, its message text, its fix and its golden test. |
| [E6019 diagnostic agent](diag-e6019-agent.md) | E6019 diagnostic agent | Owns the E6019 page, its message text, its fix and its golden test. |
| [E6020 diagnostic agent](diag-e6020-agent.md) | E6020 diagnostic agent | Owns the E6020 page, its message text, its fix and its golden test. |
| [E6021 diagnostic agent](diag-e6021-agent.md) | E6021 diagnostic agent | Owns the E6021 page, its message text, its fix and its golden test. |
| [E6022 diagnostic agent](diag-e6022-agent.md) | E6022 diagnostic agent | Owns the E6022 page, its message text, its fix and its golden test. |
| [E6023 diagnostic agent](diag-e6023-agent.md) | E6023 diagnostic agent | Owns the E6023 page, its message text, its fix and its golden test. |
| [E6024 diagnostic agent](diag-e6024-agent.md) | E6024 diagnostic agent | Owns the E6024 page, its message text, its fix and its golden test. |
| [E6025 diagnostic agent](diag-e6025-agent.md) | E6025 diagnostic agent | Owns the E6025 page, its message text, its fix and its golden test. |
| [E7001 diagnostic agent](diag-e7001-agent.md) | E7001 diagnostic agent | Owns the E7001 page, its message text, its fix and its golden test. |
| [E7002 diagnostic agent](diag-e7002-agent.md) | E7002 diagnostic agent | Owns the E7002 page, its message text, its fix and its golden test. |
| [E7003 diagnostic agent](diag-e7003-agent.md) | E7003 diagnostic agent | Owns the E7003 page, its message text, its fix and its golden test. |
| [E7004 diagnostic agent](diag-e7004-agent.md) | E7004 diagnostic agent | Owns the E7004 page, its message text, its fix and its golden test. |
| [E7005 diagnostic agent](diag-e7005-agent.md) | E7005 diagnostic agent | Owns the E7005 page, its message text, its fix and its golden test. |
| [E7006 diagnostic agent](diag-e7006-agent.md) | E7006 diagnostic agent | Owns the E7006 page, its message text, its fix and its golden test. |
| [E7007 diagnostic agent](diag-e7007-agent.md) | E7007 diagnostic agent | Owns the E7007 page, its message text, its fix and its golden test. |
| [E7008 diagnostic agent](diag-e7008-agent.md) | E7008 diagnostic agent | Owns the E7008 page, its message text, its fix and its golden test. |
| [E7009 diagnostic agent](diag-e7009-agent.md) | E7009 diagnostic agent | Owns the E7009 page, its message text, its fix and its golden test. |
| [E7010 diagnostic agent](diag-e7010-agent.md) | E7010 diagnostic agent | Owns the E7010 page, its message text, its fix and its golden test. |
| [E7011 diagnostic agent](diag-e7011-agent.md) | E7011 diagnostic agent | Owns the E7011 page, its message text, its fix and its golden test. |
| [E7012 diagnostic agent](diag-e7012-agent.md) | E7012 diagnostic agent | Owns the E7012 page, its message text, its fix and its golden test. |
| [E7013 diagnostic agent](diag-e7013-agent.md) | E7013 diagnostic agent | Owns the E7013 page, its message text, its fix and its golden test. |
| [E7014 diagnostic agent](diag-e7014-agent.md) | E7014 diagnostic agent | Owns the E7014 page, its message text, its fix and its golden test. |
| [E7015 diagnostic agent](diag-e7015-agent.md) | E7015 diagnostic agent | Owns the E7015 page, its message text, its fix and its golden test. |
| [E7016 diagnostic agent](diag-e7016-agent.md) | E7016 diagnostic agent | Owns the E7016 page, its message text, its fix and its golden test. |
| [E7017 diagnostic agent](diag-e7017-agent.md) | E7017 diagnostic agent | Owns the E7017 page, its message text, its fix and its golden test. |
| [E7018 diagnostic agent](diag-e7018-agent.md) | E7018 diagnostic agent | Owns the E7018 page, its message text, its fix and its golden test. |
| [E7019 diagnostic agent](diag-e7019-agent.md) | E7019 diagnostic agent | Owns the E7019 page, its message text, its fix and its golden test. |
| [E7020 diagnostic agent](diag-e7020-agent.md) | E7020 diagnostic agent | Owns the E7020 page, its message text, its fix and its golden test. |
| [E8001 diagnostic agent](diag-e8001-agent.md) | E8001 diagnostic agent | Owns the E8001 page, its message text, its fix and its golden test. |
| [E8002 diagnostic agent](diag-e8002-agent.md) | E8002 diagnostic agent | Owns the E8002 page, its message text, its fix and its golden test. |
| [E8003 diagnostic agent](diag-e8003-agent.md) | E8003 diagnostic agent | Owns the E8003 page, its message text, its fix and its golden test. |
| [E8004 diagnostic agent](diag-e8004-agent.md) | E8004 diagnostic agent | Owns the E8004 page, its message text, its fix and its golden test. |
| [E8005 diagnostic agent](diag-e8005-agent.md) | E8005 diagnostic agent | Owns the E8005 page, its message text, its fix and its golden test. |
| [E8006 diagnostic agent](diag-e8006-agent.md) | E8006 diagnostic agent | Owns the E8006 page, its message text, its fix and its golden test. |
| [E8007 diagnostic agent](diag-e8007-agent.md) | E8007 diagnostic agent | Owns the E8007 page, its message text, its fix and its golden test. |
| [E8008 diagnostic agent](diag-e8008-agent.md) | E8008 diagnostic agent | Owns the E8008 page, its message text, its fix and its golden test. |
| [E8009 diagnostic agent](diag-e8009-agent.md) | E8009 diagnostic agent | Owns the E8009 page, its message text, its fix and its golden test. |
| [E8010 diagnostic agent](diag-e8010-agent.md) | E8010 diagnostic agent | Owns the E8010 page, its message text, its fix and its golden test. |
| [E8011 diagnostic agent](diag-e8011-agent.md) | E8011 diagnostic agent | Owns the E8011 page, its message text, its fix and its golden test. |
| [E8012 diagnostic agent](diag-e8012-agent.md) | E8012 diagnostic agent | Owns the E8012 page, its message text, its fix and its golden test. |
| [E8013 diagnostic agent](diag-e8013-agent.md) | E8013 diagnostic agent | Owns the E8013 page, its message text, its fix and its golden test. |
| [E8014 diagnostic agent](diag-e8014-agent.md) | E8014 diagnostic agent | Owns the E8014 page, its message text, its fix and its golden test. |
| [E8015 diagnostic agent](diag-e8015-agent.md) | E8015 diagnostic agent | Owns the E8015 page, its message text, its fix and its golden test. |
| [E8016 diagnostic agent](diag-e8016-agent.md) | E8016 diagnostic agent | Owns the E8016 page, its message text, its fix and its golden test. |
| [E8017 diagnostic agent](diag-e8017-agent.md) | E8017 diagnostic agent | Owns the E8017 page, its message text, its fix and its golden test. |
| [E8018 diagnostic agent](diag-e8018-agent.md) | E8018 diagnostic agent | Owns the E8018 page, its message text, its fix and its golden test. |
| [E8019 diagnostic agent](diag-e8019-agent.md) | E8019 diagnostic agent | Owns the E8019 page, its message text, its fix and its golden test. |
| [E8020 diagnostic agent](diag-e8020-agent.md) | E8020 diagnostic agent | Owns the E8020 page, its message text, its fix and its golden test. |
| [E8021 diagnostic agent](diag-e8021-agent.md) | E8021 diagnostic agent | Owns the E8021 page, its message text, its fix and its golden test. |
| [E8022 diagnostic agent](diag-e8022-agent.md) | E8022 diagnostic agent | Owns the E8022 page, its message text, its fix and its golden test. |
| [E8023 diagnostic agent](diag-e8023-agent.md) | E8023 diagnostic agent | Owns the E8023 page, its message text, its fix and its golden test. |
| [E8024 diagnostic agent](diag-e8024-agent.md) | E8024 diagnostic agent | Owns the E8024 page, its message text, its fix and its golden test. |
| [E8025 diagnostic agent](diag-e8025-agent.md) | E8025 diagnostic agent | Owns the E8025 page, its message text, its fix and its golden test. |
| [E8026 diagnostic agent](diag-e8026-agent.md) | E8026 diagnostic agent | Owns the E8026 page, its message text, its fix and its golden test. |
| [E8027 diagnostic agent](diag-e8027-agent.md) | E8027 diagnostic agent | Owns the E8027 page, its message text, its fix and its golden test. |
| [E8028 diagnostic agent](diag-e8028-agent.md) | E8028 diagnostic agent | Owns the E8028 page, its message text, its fix and its golden test. |
| [E8029 diagnostic agent](diag-e8029-agent.md) | E8029 diagnostic agent | Owns the E8029 page, its message text, its fix and its golden test. |
| [E8030 diagnostic agent](diag-e8030-agent.md) | E8030 diagnostic agent | Owns the E8030 page, its message text, its fix and its golden test. |
| [E9001 diagnostic agent](diag-e9001-agent.md) | E9001 diagnostic agent | Owns the E9001 page, its message text, its fix and its golden test. |
| [E9002 diagnostic agent](diag-e9002-agent.md) | E9002 diagnostic agent | Owns the E9002 page, its message text, its fix and its golden test. |
| [E9003 diagnostic agent](diag-e9003-agent.md) | E9003 diagnostic agent | Owns the E9003 page, its message text, its fix and its golden test. |
| [E9004 diagnostic agent](diag-e9004-agent.md) | E9004 diagnostic agent | Owns the E9004 page, its message text, its fix and its golden test. |
| [E9005 diagnostic agent](diag-e9005-agent.md) | E9005 diagnostic agent | Owns the E9005 page, its message text, its fix and its golden test. |
| [E9006 diagnostic agent](diag-e9006-agent.md) | E9006 diagnostic agent | Owns the E9006 page, its message text, its fix and its golden test. |
| [E9007 diagnostic agent](diag-e9007-agent.md) | E9007 diagnostic agent | Owns the E9007 page, its message text, its fix and its golden test. |
| [E9008 diagnostic agent](diag-e9008-agent.md) | E9008 diagnostic agent | Owns the E9008 page, its message text, its fix and its golden test. |
| [E9009 diagnostic agent](diag-e9009-agent.md) | E9009 diagnostic agent | Owns the E9009 page, its message text, its fix and its golden test. |
| [E9010 diagnostic agent](diag-e9010-agent.md) | E9010 diagnostic agent | Owns the E9010 page, its message text, its fix and its golden test. |
| [E9011 diagnostic agent](diag-e9011-agent.md) | E9011 diagnostic agent | Owns the E9011 page, its message text, its fix and its golden test. |
| [E9012 diagnostic agent](diag-e9012-agent.md) | E9012 diagnostic agent | Owns the E9012 page, its message text, its fix and its golden test. |
| [E9013 diagnostic agent](diag-e9013-agent.md) | E9013 diagnostic agent | Owns the E9013 page, its message text, its fix and its golden test. |
| [E9014 diagnostic agent](diag-e9014-agent.md) | E9014 diagnostic agent | Owns the E9014 page, its message text, its fix and its golden test. |
| [E9015 diagnostic agent](diag-e9015-agent.md) | E9015 diagnostic agent | Owns the E9015 page, its message text, its fix and its golden test. |
| [E9016 diagnostic agent](diag-e9016-agent.md) | E9016 diagnostic agent | Owns the E9016 page, its message text, its fix and its golden test. |
| [E9017 diagnostic agent](diag-e9017-agent.md) | E9017 diagnostic agent | Owns the E9017 page, its message text, its fix and its golden test. |
| [E9018 diagnostic agent](diag-e9018-agent.md) | E9018 diagnostic agent | Owns the E9018 page, its message text, its fix and its golden test. |
| [E9019 diagnostic agent](diag-e9019-agent.md) | E9019 diagnostic agent | Owns the E9019 page, its message text, its fix and its golden test. |
| [E9020 diagnostic agent](diag-e9020-agent.md) | E9020 diagnostic agent | Owns the E9020 page, its message text, its fix and its golden test. |
| [E9021 diagnostic agent](diag-e9021-agent.md) | E9021 diagnostic agent | Owns the E9021 page, its message text, its fix and its golden test. |
| [E9022 diagnostic agent](diag-e9022-agent.md) | E9022 diagnostic agent | Owns the E9022 page, its message text, its fix and its golden test. |
| [E9023 diagnostic agent](diag-e9023-agent.md) | E9023 diagnostic agent | Owns the E9023 page, its message text, its fix and its golden test. |
| [E9024 diagnostic agent](diag-e9024-agent.md) | E9024 diagnostic agent | Owns the E9024 page, its message text, its fix and its golden test. |
| [E9025 diagnostic agent](diag-e9025-agent.md) | E9025 diagnostic agent | Owns the E9025 page, its message text, its fix and its golden test. |
| [W1001 diagnostic agent](diag-w1001-agent.md) | W1001 diagnostic agent | Owns the W1001 page, its message text, its fix and its golden test. |
| [W1002 diagnostic agent](diag-w1002-agent.md) | W1002 diagnostic agent | Owns the W1002 page, its message text, its fix and its golden test. |
| [W1003 diagnostic agent](diag-w1003-agent.md) | W1003 diagnostic agent | Owns the W1003 page, its message text, its fix and its golden test. |
| [W1004 diagnostic agent](diag-w1004-agent.md) | W1004 diagnostic agent | Owns the W1004 page, its message text, its fix and its golden test. |
| [W1005 diagnostic agent](diag-w1005-agent.md) | W1005 diagnostic agent | Owns the W1005 page, its message text, its fix and its golden test. |
| [W1006 diagnostic agent](diag-w1006-agent.md) | W1006 diagnostic agent | Owns the W1006 page, its message text, its fix and its golden test. |
| [W1007 diagnostic agent](diag-w1007-agent.md) | W1007 diagnostic agent | Owns the W1007 page, its message text, its fix and its golden test. |
| [W1008 diagnostic agent](diag-w1008-agent.md) | W1008 diagnostic agent | Owns the W1008 page, its message text, its fix and its golden test. |
| [W1009 diagnostic agent](diag-w1009-agent.md) | W1009 diagnostic agent | Owns the W1009 page, its message text, its fix and its golden test. |
| [W1010 diagnostic agent](diag-w1010-agent.md) | W1010 diagnostic agent | Owns the W1010 page, its message text, its fix and its golden test. |
| [W1011 diagnostic agent](diag-w1011-agent.md) | W1011 diagnostic agent | Owns the W1011 page, its message text, its fix and its golden test. |
| [W1012 diagnostic agent](diag-w1012-agent.md) | W1012 diagnostic agent | Owns the W1012 page, its message text, its fix and its golden test. |
| [W1013 diagnostic agent](diag-w1013-agent.md) | W1013 diagnostic agent | Owns the W1013 page, its message text, its fix and its golden test. |
| [W1014 diagnostic agent](diag-w1014-agent.md) | W1014 diagnostic agent | Owns the W1014 page, its message text, its fix and its golden test. |
| [W1015 diagnostic agent](diag-w1015-agent.md) | W1015 diagnostic agent | Owns the W1015 page, its message text, its fix and its golden test. |
| [W1016 diagnostic agent](diag-w1016-agent.md) | W1016 diagnostic agent | Owns the W1016 page, its message text, its fix and its golden test. |
| [W1017 diagnostic agent](diag-w1017-agent.md) | W1017 diagnostic agent | Owns the W1017 page, its message text, its fix and its golden test. |
| [W1018 diagnostic agent](diag-w1018-agent.md) | W1018 diagnostic agent | Owns the W1018 page, its message text, its fix and its golden test. |
| [W1019 diagnostic agent](diag-w1019-agent.md) | W1019 diagnostic agent | Owns the W1019 page, its message text, its fix and its golden test. |
| [W1020 diagnostic agent](diag-w1020-agent.md) | W1020 diagnostic agent | Owns the W1020 page, its message text, its fix and its golden test. |
| [W1021 diagnostic agent](diag-w1021-agent.md) | W1021 diagnostic agent | Owns the W1021 page, its message text, its fix and its golden test. |
| [W1022 diagnostic agent](diag-w1022-agent.md) | W1022 diagnostic agent | Owns the W1022 page, its message text, its fix and its golden test. |
| [W1023 diagnostic agent](diag-w1023-agent.md) | W1023 diagnostic agent | Owns the W1023 page, its message text, its fix and its golden test. |
| [W1024 diagnostic agent](diag-w1024-agent.md) | W1024 diagnostic agent | Owns the W1024 page, its message text, its fix and its golden test. |
| [W1025 diagnostic agent](diag-w1025-agent.md) | W1025 diagnostic agent | Owns the W1025 page, its message text, its fix and its golden test. |
| [W1026 diagnostic agent](diag-w1026-agent.md) | W1026 diagnostic agent | Owns the W1026 page, its message text, its fix and its golden test. |
| [W1027 diagnostic agent](diag-w1027-agent.md) | W1027 diagnostic agent | Owns the W1027 page, its message text, its fix and its golden test. |
| [W1028 diagnostic agent](diag-w1028-agent.md) | W1028 diagnostic agent | Owns the W1028 page, its message text, its fix and its golden test. |
| [W1029 diagnostic agent](diag-w1029-agent.md) | W1029 diagnostic agent | Owns the W1029 page, its message text, its fix and its golden test. |
| [W1030 diagnostic agent](diag-w1030-agent.md) | W1030 diagnostic agent | Owns the W1030 page, its message text, its fix and its golden test. |
| [W1031 diagnostic agent](diag-w1031-agent.md) | W1031 diagnostic agent | Owns the W1031 page, its message text, its fix and its golden test. |
| [W1032 diagnostic agent](diag-w1032-agent.md) | W1032 diagnostic agent | Owns the W1032 page, its message text, its fix and its golden test. |
| [W1033 diagnostic agent](diag-w1033-agent.md) | W1033 diagnostic agent | Owns the W1033 page, its message text, its fix and its golden test. |
| [W1034 diagnostic agent](diag-w1034-agent.md) | W1034 diagnostic agent | Owns the W1034 page, its message text, its fix and its golden test. |
| [W1035 diagnostic agent](diag-w1035-agent.md) | W1035 diagnostic agent | Owns the W1035 page, its message text, its fix and its golden test. |
| [W1036 diagnostic agent](diag-w1036-agent.md) | W1036 diagnostic agent | Owns the W1036 page, its message text, its fix and its golden test. |
| [W1037 diagnostic agent](diag-w1037-agent.md) | W1037 diagnostic agent | Owns the W1037 page, its message text, its fix and its golden test. |
| [W1038 diagnostic agent](diag-w1038-agent.md) | W1038 diagnostic agent | Owns the W1038 page, its message text, its fix and its golden test. |
| [W1039 diagnostic agent](diag-w1039-agent.md) | W1039 diagnostic agent | Owns the W1039 page, its message text, its fix and its golden test. |
| [W1040 diagnostic agent](diag-w1040-agent.md) | W1040 diagnostic agent | Owns the W1040 page, its message text, its fix and its golden test. |
| [W1041 diagnostic agent](diag-w1041-agent.md) | W1041 diagnostic agent | Owns the W1041 page, its message text, its fix and its golden test. |
| [W1042 diagnostic agent](diag-w1042-agent.md) | W1042 diagnostic agent | Owns the W1042 page, its message text, its fix and its golden test. |
| [W1043 diagnostic agent](diag-w1043-agent.md) | W1043 diagnostic agent | Owns the W1043 page, its message text, its fix and its golden test. |
| [W1044 diagnostic agent](diag-w1044-agent.md) | W1044 diagnostic agent | Owns the W1044 page, its message text, its fix and its golden test. |
| [W1045 diagnostic agent](diag-w1045-agent.md) | W1045 diagnostic agent | Owns the W1045 page, its message text, its fix and its golden test. |
| [E4101 diagnostic agent](diag-e4101-agent.md) | E4101 diagnostic agent | Owns the E4101 page, its message text, its fix and its golden test. |
| [E4102 diagnostic agent](diag-e4102-agent.md) | E4102 diagnostic agent | Owns the E4102 page, its message text, its fix and its golden test. |
| [E4103 diagnostic agent](diag-e4103-agent.md) | E4103 diagnostic agent | Owns the E4103 page, its message text, its fix and its golden test. |
| [E4104 diagnostic agent](diag-e4104-agent.md) | E4104 diagnostic agent | Owns the E4104 page, its message text, its fix and its golden test. |
| [E4105 diagnostic agent](diag-e4105-agent.md) | E4105 diagnostic agent | Owns the E4105 page, its message text, its fix and its golden test. |
| [E4106 diagnostic agent](diag-e4106-agent.md) | E4106 diagnostic agent | Owns the E4106 page, its message text, its fix and its golden test. |
| [E4107 diagnostic agent](diag-e4107-agent.md) | E4107 diagnostic agent | Owns the E4107 page, its message text, its fix and its golden test. |
| [E4108 diagnostic agent](diag-e4108-agent.md) | E4108 diagnostic agent | Owns the E4108 page, its message text, its fix and its golden test. |
| [E4109 diagnostic agent](diag-e4109-agent.md) | E4109 diagnostic agent | Owns the E4109 page, its message text, its fix and its golden test. |
| [E4110 diagnostic agent](diag-e4110-agent.md) | E4110 diagnostic agent | Owns the E4110 page, its message text, its fix and its golden test. |
| [E4111 diagnostic agent](diag-e4111-agent.md) | E4111 diagnostic agent | Owns the E4111 page, its message text, its fix and its golden test. |
| [E4112 diagnostic agent](diag-e4112-agent.md) | E4112 diagnostic agent | Owns the E4112 page, its message text, its fix and its golden test. |
| [E4113 diagnostic agent](diag-e4113-agent.md) | E4113 diagnostic agent | Owns the E4113 page, its message text, its fix and its golden test. |
| [E4114 diagnostic agent](diag-e4114-agent.md) | E4114 diagnostic agent | Owns the E4114 page, its message text, its fix and its golden test. |
| [E4115 diagnostic agent](diag-e4115-agent.md) | E4115 diagnostic agent | Owns the E4115 page, its message text, its fix and its golden test. |
| [E4116 diagnostic agent](diag-e4116-agent.md) | E4116 diagnostic agent | Owns the E4116 page, its message text, its fix and its golden test. |
| [E4117 diagnostic agent](diag-e4117-agent.md) | E4117 diagnostic agent | Owns the E4117 page, its message text, its fix and its golden test. |
| [E4118 diagnostic agent](diag-e4118-agent.md) | E4118 diagnostic agent | Owns the E4118 page, its message text, its fix and its golden test. |
| [E4119 diagnostic agent](diag-e4119-agent.md) | E4119 diagnostic agent | Owns the E4119 page, its message text, its fix and its golden test. |
| [E4120 diagnostic agent](diag-e4120-agent.md) | E4120 diagnostic agent | Owns the E4120 page, its message text, its fix and its golden test. |
| [E4121 diagnostic agent](diag-e4121-agent.md) | E4121 diagnostic agent | Owns the E4121 page, its message text, its fix and its golden test. |
| [E4122 diagnostic agent](diag-e4122-agent.md) | E4122 diagnostic agent | Owns the E4122 page, its message text, its fix and its golden test. |
| [E4123 diagnostic agent](diag-e4123-agent.md) | E4123 diagnostic agent | Owns the E4123 page, its message text, its fix and its golden test. |
| [E4124 diagnostic agent](diag-e4124-agent.md) | E4124 diagnostic agent | Owns the E4124 page, its message text, its fix and its golden test. |
| [E4125 diagnostic agent](diag-e4125-agent.md) | E4125 diagnostic agent | Owns the E4125 page, its message text, its fix and its golden test. |
| [E4126 diagnostic agent](diag-e4126-agent.md) | E4126 diagnostic agent | Owns the E4126 page, its message text, its fix and its golden test. |
| [E4127 diagnostic agent](diag-e4127-agent.md) | E4127 diagnostic agent | Owns the E4127 page, its message text, its fix and its golden test. |
| [E4128 diagnostic agent](diag-e4128-agent.md) | E4128 diagnostic agent | Owns the E4128 page, its message text, its fix and its golden test. |
| [E4129 diagnostic agent](diag-e4129-agent.md) | E4129 diagnostic agent | Owns the E4129 page, its message text, its fix and its golden test. |
| [E4130 diagnostic agent](diag-e4130-agent.md) | E4130 diagnostic agent | Owns the E4130 page, its message text, its fix and its golden test. |
| [Type soundness claim agent](verify-type-soundness-agent.md) | Type soundness claim agent | Owns the claim: a well-typed program does not get stuck at runtime. |
| [Exhaustiveness claim agent](verify-exhaustiveness-agent.md) | Exhaustiveness claim agent | Owns the claim: every match that the compiler accepts covers all cases. |
| [Effect safety claim agent](verify-effect-safety-agent.md) | Effect safety claim agent | Owns the claim: a pure function performs no effect. |
| [Borrow safety claim agent](verify-borrow-safety-agent.md) | Borrow safety claim agent | Owns the claim: no reference is used after its owner is dropped. |
| [Contract claim agent](verify-contract-check-agent.md) | Contract claim agent | Owns the claim: a requires clause holds at every call in debug builds. |
| [SIR invariant claim agent](verify-sir-invariants-agent.md) | SIR invariant claim agent | Owns the claim: every sir that reaches a backend passes the verifier. |
| [Output validity claim agent](verify-output-parses-agent.md) | Output validity claim agent | Owns the claim: emitted source parses in the target language. |
| [Cross-target parity claim agent](verify-cross-target-parity-agent.md) | Cross-target parity claim agent | Owns the claim: two stable backends produce the same observable result. |
| [Determinism claim agent](verify-determinism-agent.md) | Determinism claim agent | Owns the claim: the same input produces byte-identical output. |
| [Replay claim agent](verify-replay-agent.md) | Replay claim agent | Owns the claim: a recorded run reproduces exactly. |
| [Folding preserves value agent](verify-fold-value-agent.md) | Folding preserves value agent | Owns the claim: constant folding never changes the value of an expression. |
| [DCE keeps effects agent](verify-dce-purity-agent.md) | DCE keeps effects agent | Owns the claim: dead code elimination never removes an impure instruction. |
| [CSE merges only pure code agent](verify-cse-purity-agent.md) | CSE merges only pure code agent | Owns the claim: common subexpression elimination never merges an impure expression. |
| [Inlining preserves scope agent](verify-inline-scope-agent.md) | Inlining preserves scope agent | Owns the claim: an inlined function sees the same bindings it saw before. |
| [Monomorphisation terminates agent](verify-mono-termination-agent.md) | Monomorphisation terminates agent | Owns the claim: generic instantiation always ends or reports a bound. |
| [Defer runs on error paths agent](verify-drop-on-error-agent.md) | Defer runs on error paths agent | Owns the claim: a defer executes when the block exits through an error. |
| [Async state machine correctness agent](verify-async-state-agent.md) | Async state machine correctness agent | Owns the claim: an await resumes exactly where it suspended. |
| [Lock order is acyclic agent](verify-lock-order-agent.md) | Lock order is acyclic agent | Owns the claim: no two types declare a cycle in their lock order. |
| [Cancellation is observable agent](verify-cancel-visible-agent.md) | Cancellation is observable agent | Owns the claim: a cancelled task returns an error, never silence. |
| [Budget stops the agent agent](verify-budget-stop-agent.md) | Budget stops the agent agent | Owns the claim: an agent over budget stops at the next step boundary. |
| [Handoff payload matches agent](verify-handoff-typed-agent.md) | Handoff payload matches agent | Owns the claim: a handoff payload has the target agent's input type. |
| [Model reply is validated agent](verify-llm-schema-agent.md) | Model reply is validated agent | Owns the claim: a reply is bound only after it validates against t. |
| [Summary hash tracks source agent](verify-summary-hash-agent.md) | Summary hash tracks source agent | Owns the claim: a summary is valid only for the source it describes. |
| [Pack hash covers content and model agent](verify-pack-hash-agent.md) | Pack hash covers content and model agent | Owns the claim: two different calls never share a pack hash. |
| [Diagnostic codes are stable agent](verify-diagnostic-stable-agent.md) | Diagnostic codes are stable agent | Owns the claim: a code never changes meaning between releases. |
| [Fixes are applicable agent](verify-fix-applies-agent.md) | Fixes are applicable agent | Owns the claim: a suggested fix can be applied unchanged. |
| [Diagnostic precision agent](verify-precision-sample-agent.md) | Diagnostic precision agent | Owns the claim: at least 95% of emitted errors are true positives. |
| [Error escape rate agent](verify-escape-rate-agent.md) | Error escape rate agent | Owns the claim: fewer than 1 in 1000 accepted programs fail a type-level test. |
| [Incremental rebuild time agent](verify-rebuild-time-agent.md) | Incremental rebuild time agent | Owns the claim: a one-line edit rebuilds in under 200 ms. |
| [Token saving agent](verify-token-saving-agent.md) | Token saving agent | Owns the claim: a 40-turn task uses 55% fewer tokens than the baseline. |
| [Standard library parity agent](verify-stdlib-parity-agent.md) | Standard library parity agent | Owns the claim: one stdlib implementation behaves the same on every target. |
| [Shim completeness agent](verify-shim-complete-agent.md) | Shim completeness agent | Owns the claim: every used feature has a shim on every stable target. |
| [Escape hatches are counted agent](verify-unsafe-counted-agent.md) | Escape hatches are counted agent | Owns the claim: every unsafe, extern and @backend appears in the module report. |
| [Least privilege agent](verify-capability-least-agent.md) | Least privilege agent | Owns the claim: a program cannot use an effect its manifest does not grant. |
| [Doc examples compile agent](verify-doc-example-agent.md) | Doc examples compile agent | Owns the claim: every code block in the docs compiles. |
| [Docs links resolve agent](verify-link-valid-agent.md) | Docs links resolve agent | Owns the claim: every relative link in the docs set points to a real file. |
| [Grammar round-trip agent](verify-grammar-rt-agent.md) | Grammar round-trip agent | Owns the claim: formatting then parsing yields the same tree. |
| [CST losslessness agent](verify-cst-lossless-agent.md) | CST losslessness agent | Owns the claim: the cst keeps every byte of the source. |
| [Mangled names are unique agent](verify-name-mangle-agent.md) | Mangled names are unique agent | Owns the claim: no two items share a mangled name on any target. |
| [Source maps are complete agent](verify-source-map-agent.md) | Source maps are complete agent | Owns the claim: every generated range maps to a setu range. |
| [Ledger completeness agent](verify-ledger-complete-agent.md) | Ledger completeness agent | Owns the claim: a completed task has no ledger line in the applied state. |
| [Checkpoint resume agent](verify-checkpoint-resume-agent.md) | Checkpoint resume agent | Owns the claim: a resumed session rebuilds the same ledger and assumption state. |
| [Assumption expiry fires agent](verify-assumption-expiry-agent.md) | Assumption expiry fires agent | Owns the claim: an assumption is marked stale when a file in its expiry set changes. |
| [A failed gate stops the next step agent](verify-gate-stops-agent.md) | A failed gate stops the next step agent | Owns the claim: no step starts after a failed gate. |
| [Rollback leaves a clean tree agent](verify-rollback-clean-agent.md) | Rollback leaves a clean tree agent | Owns the claim: after a rollback the tree hash equals the checkpoint hash. |
| [Mistake budget stops the task agent](verify-budget-three-agent.md) | Mistake budget stops the task agent | Owns the claim: three failed gates stop the task and write the report. |
| [Handoff stays within the cap agent](verify-handoff-size-agent.md) | Handoff stays within the cap agent | Owns the claim: a handoff payload is under 1500 tokens. |
| [Stale summary is refused agent](verify-stale-summary-refused-agent.md) | Stale summary is refused agent | Owns the claim: a summary whose hash does not match is never used. |
| [Duplicate helpers are reported agent](verify-duplicate-helper-agent.md) | Duplicate helpers are reported agent | Owns the claim: two functions with the same normalised body are reported. |
| [Edge-case corpus is applied agent](verify-edge-corpus-agent.md) | Edge-case corpus is applied agent | Owns the claim: every function with a list, number or string input is tested on the 60 inputs. |
| [The 200-step benchmark runs agent](verify-benchmark-200-agent.md) | The 200-step benchmark runs agent | Owns the claim: the benchmark completes and is scored on the four numbers. |
| [Replay reproduces a long failure agent](verify-replay-exact-agent.md) | Replay reproduces a long failure agent | Owns the claim: a replayed long task fails at the same step with the same message. |
| [Every document has an owner agent](verify-owner-coverage-agent.md) | Every document has an owner agent | Owns the claim: no document is missing an owner agent. |
| [No agent owns two documents agent](verify-no-duplicate-owner-agent.md) | No agent owns two documents agent | Owns the claim: each owner agent appears exactly once in the registry. |
| [Fleet budgets are enforced agent](verify-fleet-budget-agent.md) | Fleet budgets are enforced agent | Owns the claim: no unit owner exceeds its group budget. |
| [No edit against a stale view agent](verify-drift-zero-agent.md) | No edit against a stale view agent | Owns the claim: every patch span is re-read before it is applied. |
| [Ledger match on the final diff agent](verify-scope-ratio-agent.md) | Ledger match on the final diff agent | Owns the claim: above 0.9 of the changed lines map to a ledger line. |
| [A green test stays green agent](verify-green-stays-green-agent.md) | A green test stays green agent | Owns the claim: a test that passed at a checkpoint still passes at the next. |
| [Mistake classes fall agent](verify-mistake-class-drop-agent.md) | Mistake classes fall agent | Owns the claim: every class in the taxonomy has a detector that fires in the benchmark. |
| [Token cost per accepted patch falls agent](verify-token-per-patch-agent.md) | Token cost per accepted patch falls agent | Owns the claim: 55% below the baseline on the 200-step task. |
| [Lexer token coverage agent](test-t-001-agent.md) | Lexer token coverage agent | Owns the test T-001: Every token type has a positive and a negative case. |
| [Lexer span accuracy agent](test-t-002-agent.md) | Lexer span accuracy agent | Owns the test T-002: Every token's byte span matches the source slice. |
| [Lexer error recovery agent](test-t-003-agent.md) | Lexer error recovery agent | Owns the test T-003: A bad token produces one diagnostic and the lexer continues. |
| [Parser precedence table agent](test-t-004-agent.md) | Parser precedence table agent | Owns the test T-004: Every precedence pair has an expression that distinguishes it. |
| [Parser error recovery agent](test-t-005-agent.md) | Parser error recovery agent | Owns the test T-005: One syntax error does not produce a cascade of ten. |
| [CST losslessness agent](test-t-006-agent.md) | CST losslessness agent | Owns the test T-006: Concatenating the CST leaves the source bytes unchanged. |
| [Formatter round-trip agent](test-t-007-agent.md) | Formatter round-trip agent | Owns the test T-007: format(parse(x)) parses to the same tree. |
| [Name resolution scope rules agent](test-t-008-agent.md) | Name resolution scope rules agent | Owns the test T-008: Shadowing, hoisting and visibility each have cases. |
| [Type inference cases agent](test-t-009-agent.md) | Type inference cases agent | Owns the test T-009: One case per inference rule in the spec. |
| [Type error messages agent](test-t-010-agent.md) | Type error messages agent | Owns the test T-010: Each E40xx code has a golden message file. |
| [Exhaustiveness proof cases agent](test-t-011-agent.md) | Exhaustiveness proof cases agent | Owns the test T-011: Complete, incomplete and unreachable match cases. |
| [Borrow checker cases agent](test-t-012-agent.md) | Borrow checker cases agent | Owns the test T-012: Move, double move, borrow outlives owner. |
| [Effect inference cases agent](test-t-013-agent.md) | Effect inference cases agent | Owns the test T-013: One case per effect rule and per handler rule. |
| [Contract checking cases agent](test-t-014-agent.md) | Contract checking cases agent | Owns the test T-014: A violated pre-condition fails at runtime with the clause text. |
| [SIR verifier invariants agent](test-t-015-agent.md) | SIR verifier invariants agent | Owns the test T-015: Random SIR trees are accepted or rejected consistently. |
| [SIR round-trip agent](test-t-016-agent.md) | SIR round-trip agent | Owns the test T-016: Print and re-parse SIR yields the same tree. |
| [Monomorphiser termination agent](test-t-017-agent.md) | Monomorphiser termination agent | Owns the test T-017: A recursive generic hits the bound and reports it. |
| [Closure conversion cases agent](test-t-018-agent.md) | Closure conversion cases agent | Owns the test T-018: Captured by value, by move, and the escape error. |
| [Drop placement on error paths agent](test-t-019-agent.md) | Drop placement on error paths agent | Owns the test T-019: A defer runs when a function returns Err. |
| [Async state machine cases agent](test-t-020-agent.md) | Async state machine cases agent | Owns the test T-020: Await before, between and after a loop. |
| [Match decision tree optimality agent](test-t-021-agent.md) | Match decision tree optimality agent | Owns the test T-021: The tree depth matches the expected bound for the test patterns. |
| [Inliner budget agent](test-t-022-agent.md) | Inliner budget agent | Owns the test T-022: A function over the budget is not inlined and says why. |
| [Const fold correctness agent](test-t-023-agent.md) | Const fold correctness agent | Owns the test T-023: Folding a constant expression preserves its value. |
| [CSE purity guard agent](test-t-024-agent.md) | CSE purity guard agent | Owns the test T-024: An impure expression is never merged. |
| [DCE safety agent](test-t-025-agent.md) | DCE safety agent | Owns the test T-025: An impure call is never removed. |
| [Escape analysis soundness agent](test-t-026-agent.md) | Escape analysis soundness agent | Owns the test T-026: An allocation marked non-escaping is never observed after its scope. |
| [Tail call conversion agent](test-t-027-agent.md) | Tail call conversion agent | Owns the test T-027: A @tailcall function with 100k depth does not overflow the stack. |
| [JS backend: expression coverage agent](test-t-028-agent.md) | JS backend: expression coverage agent | Owns the test T-028: Every expression construct compiles and runs on node 20. |
| [JS backend: numeric edge cases agent](test-t-029-agent.md) | JS backend: numeric edge cases agent | Owns the test T-029: 2^53 boundaries, NaN, negative zero. |
| [Python backend: expression coverage agent](test-t-030-agent.md) | Python backend: expression coverage agent | Owns the test T-030: Every expression construct compiles and runs on CPython 3.12. |
| [Python backend: Result shim agent](test-t-031-agent.md) | Python backend: Result shim agent | Owns the test T-031: Result and ? behave identically to the JS backend. |
| [TypeScript backend: tsc acceptance agent](test-t-032-agent.md) | TypeScript backend: tsc acceptance agent | Owns the test T-032: Emitted TypeScript passes tsc --strict with no error. |
| [Java backend: switch and sealed types agent](test-t-033-agent.md) | Java backend: switch and sealed types agent | Owns the test T-033: Enum match lowers to a sealed switch with no fallthrough. |
| [Go backend: error returns agent](test-t-034-agent.md) | Go backend: error returns agent | Owns the test T-034: Every Result becomes an (T, error) return. |
| [Rust backend: ownership mapping agent](test-t-035-agent.md) | Rust backend: ownership mapping agent | Owns the test T-035: Shared and Mutex map to Arc and Mutex with no leak. |
| [WASM backend: memory bounds agent](test-t-036-agent.md) | WASM backend: memory bounds agent | Owns the test T-036: A string past the linear memory limit is an error, not a trap. |
| [SQL backend: parameterisation agent](test-t-037-agent.md) | SQL backend: parameterisation agent | Owns the test T-037: Every query is parameterised; no literal is inlined. |
| [Cross-target stdout parity agent](test-t-038-agent.md) | Cross-target stdout parity agent | Owns the test T-038: All stable targets print the same bytes for the corpus. |
| [Cross-target error parity agent](test-t-039-agent.md) | Cross-target error parity agent | Owns the test T-039: All stable targets return the same error code for the corpus. |
| [Deterministic rebuild agent](test-t-040-agent.md) | Deterministic rebuild agent | Owns the test T-040: Two builds of the same tree have identical hashes. |
| [Incremental correctness agent](test-t-041-agent.md) | Incremental correctness agent | Owns the test T-041: An incremental build equals a clean build for a random edit. |
| [Incremental speed agent](test-t-042-agent.md) | Incremental speed agent | Owns the test T-042: One-line edit in a 50k-line project under 200 ms. |
| [Diagnostic precision sample agent](test-t-043-agent.md) | Diagnostic precision sample agent | Owns the test T-043: 500 labelled diagnostics; 95% true positive. |
| [Diagnostic actionability replay agent](test-t-044-agent.md) | Diagnostic actionability replay agent | Owns the test T-044: An agent applies the fix unchanged in 80% of cases. |
| [Token benchmark agent](test-t-045-agent.md) | Token benchmark agent | Owns the test T-045: 40-turn task; the token saving target is met. |
| [Agent budget enforcement agent](test-t-046-agent.md) | Agent budget enforcement agent | Owns the test T-046: An agent over budget stops at the next step boundary. |
| [Handoff payload check agent](test-t-047-agent.md) | Handoff payload check agent | Owns the test T-047: A mismatched payload is a compile error. |
| [LLM schema validation agent](test-t-048-agent.md) | LLM schema validation agent | Owns the test T-048: A malformed reply is repaired once, then returned as Err. |
| [Replay determinism agent](test-t-049-agent.md) | Replay determinism agent | Owns the test T-049: A replayed run reproduces the same tool outputs. |
| [Policy denial is terminal agent](test-t-050-agent.md) | Policy denial is terminal agent | Owns the test T-050: A denied tool call stops the task and is not retried. |
| [Ledger write before edit agent](test-t-051-agent.md) | Ledger write before edit agent | Owns the test T-051: An edit without a ledger line is rejected by the gate. |
| [Ledger terminal state agent](test-t-052-agent.md) | Ledger terminal state agent | Owns the test T-052: Completion with an applied line is refused. |
| [Checkpoint round-trip agent](test-t-053-agent.md) | Checkpoint round-trip agent | Owns the test T-053: Write a checkpoint, read it, compare every field. |
| [Checkpoint resume agent](test-t-054-agent.md) | Checkpoint resume agent | Owns the test T-054: A resumed session has the same ledger and assumption state. |
| [Assumption expiry agent](test-t-055-agent.md) | Assumption expiry agent | Owns the test T-055: A changed file marks the dependent assumption stale. |
| [Gate stop rule agent](test-t-056-agent.md) | Gate stop rule agent | Owns the test T-056: No step starts after a failed gate. |
| [Rollback hash agent](test-t-057-agent.md) | Rollback hash agent | Owns the test T-057: After a rollback the tree hash equals the checkpoint hash. |
| [Mistake budget agent](test-t-058-agent.md) | Mistake budget agent | Owns the test T-058: The third failed gate stops the task. |
| [Handoff token cap agent](test-t-059-agent.md) | Handoff token cap agent | Owns the test T-059: A handoff payload over 1500 tokens is refused. |
| [Stale summary refusal agent](test-t-060-agent.md) | Stale summary refusal agent | Owns the test T-060: A mutated file invalidates its summary. |
| [Duplicate helper detection agent](test-t-061-agent.md) | Duplicate helper detection agent | Owns the test T-061: Two identical normalised bodies are reported. |
| [Edge-case corpus coverage agent](test-t-062-agent.md) | Edge-case corpus coverage agent | Owns the test T-062: Every function with a list input is tested on the 60 inputs. |
| [Long-task benchmark agent](test-t-063-agent.md) | Long-task benchmark agent | Owns the test T-063: The 200-step task completes and is scored. |
| [Long-task replay agent](test-t-064-agent.md) | Long-task replay agent | Owns the test T-064: A replay fails at the same step with the same message. |
| [Owner coverage agent](test-t-065-agent.md) | Owner coverage agent | Owns the test T-065: Every document in the set has an owner agent. |
| [Owner uniqueness agent](test-t-066-agent.md) | Owner uniqueness agent | Owns the test T-066: No agent owns two documents. |
| [Fleet budget audit agent](test-t-067-agent.md) | Fleet budget audit agent | Owns the test T-067: No unit owner exceeds its group budget in a benchmark run. |
| [Patch span re-read agent](test-t-068-agent.md) | Patch span re-read agent | Owns the test T-068: The patch gate re-reads the span before applying. |
| [Ledger match ratio agent](test-t-069-agent.md) | Ledger match ratio agent | Owns the test T-069: The final diff matches the ledger above 0.9. |
| [Green test stability agent](test-t-070-agent.md) | Green test stability agent | Owns the test T-070: A test green at one checkpoint is green at the next. |
| [Repository layout agent](process-repo-layout-agent.md) | Repository layout agent | Owns the process page and its CI check: The directories of the compiler repo and what belongs in each. |
| [Branching and review agent](process-branching-agent.md) | Branching and review agent | Owns the process page and its CI check: Trunk-based development, one work package per branch, review by one owner. |
| [Commit message style agent](process-commit-style-agent.md) | Commit message style agent | Owns the process page and its CI check: Conventional commits with the work package id in the footer. |
| [Pull request checklist agent](process-pr-checklist-agent.md) | Pull request checklist agent | Owns the process page and its CI check: Tests, docs, diagnostic text, changelog line, link check. |
| [Code review guide agent](process-code-review-agent.md) | Code review guide agent | Owns the process page and its CI check: What a reviewer checks first and what they may leave to CI. |
| [Testing policy agent](process-testing-policy-agent.md) | Testing policy agent | Owns the process page and its CI check: Every pass has a unit test; every backend passes the corpus; every diagnostic has a golden file. |
| [CI pipeline agent](process-ci-pipeline-agent.md) | CI pipeline agent | Owns the process page and its CI check: Build, test, corpus, format check, link check, benchmark, release gate. |
| [Release process agent](process-release-process-agent.md) | Release process agent | Owns the process page and its CI check: Version bump, changelog, artifacts, hashes, announcement. |
| [Versioning and compatibility agent](process-versioning-agent.md) | Versioning and compatibility agent | Owns the process page and its CI check: Semver for the language, the compiler and the standard library separately. |
| [Deprecation policy agent](process-deprecation-agent.md) | Deprecation policy agent | Owns the process page and its CI check: Two minor releases of warning, a migration note, then removal. |
| [Issue triage agent](process-issue-triage-agent.md) | Issue triage agent | Owns the process page and its CI check: Labels, priority, and the one-day response target for crashes. |
| [Bug report template agent](process-bug-report-template-agent.md) | Bug report template agent | Owns the process page and its CI check: What a useful compiler bug report contains, including the SIR dump. |
| [Feature proposal template agent](process-feature-proposal-agent.md) | Feature proposal template agent | Owns the process page and its CI check: The six questions a proposal must answer before an ADR is written. |
| [ADR process agent](process-adr-process-agent.md) | ADR process agent | Owns the process page and its CI check: How a decision is proposed, reviewed, accepted and superseded. |
| [Documentation style guide agent](process-docs-style-agent.md) | Documentation style guide agent | Owns the process page and its CI check: One concept per file, short paragraphs, a link to every related page. |
| [Documentation review agent](process-doc-review-agent.md) | Documentation review agent | Owns the process page and its CI check: Accuracy, links, examples that compile, and the one-line summary at the top. |
| [Diagnostic message style agent](process-diagnostic-style-agent.md) | Diagnostic message style agent | Owns the process page and its CI check: Title, cause, fix, example; the wording rules for each field. |
| [Naming conventions agent](process-naming-conventions-agent.md) | Naming conventions agent | Owns the process page and its CI check: snake_case values, PascalCase types, the reserved prefix rules. |
| [Standard library API design agent](process-api-design-agent.md) | Standard library API design agent | Owns the process page and its CI check: Small modules, explicit errors, no hidden effects, one obvious way. |
| [Standard library deprecation agent](process-deprecation-of-stdlib-agent.md) | Standard library deprecation agent | Owns the process page and its CI check: The process for removing a stdlib item and the compatibility window. |
| [Security policy agent](process-security-policy-agent.md) | Security policy agent | Owns the process page and its CI check: How to report a vulnerability and the response time. |
| [Unsafe and extern review agent](process-unsafe-review-agent.md) | Unsafe and extern review agent | Owns the process page and its CI check: Two reviewers, a safety comment, a test for the invariant. |
| [Benchmark method agent](process-benchmark-method-agent.md) | Benchmark method agent | Owns the process page and its CI check: How the token and performance benchmarks are run and reported. |
| [Sub-agent operating rules agent](process-agent-operating-rules-agent.md) | Sub-agent operating rules agent | Owns the process page and its CI check: One job per agent, a budget, a handoff payload, no silent scope growth. |
| [Agent handoff protocol agent](process-agent-handoff-agent.md) | Agent handoff protocol agent | Owns the process page and its CI check: The payload schema, the acknowledgement and the failure path. |
| [Agent memory and context rules agent](process-agent-memory-agent.md) | Agent memory and context rules agent | Owns the process page and its CI check: What is stored, what is retrieved, what is never stored. |
| [Agent budget policy agent](process-agent-budget-agent.md) | Agent budget policy agent | Owns the process page and its CI check: Default budgets per role and the escalation path. |
| [Agent patch review gate agent](process-agent-review-gate-agent.md) | Agent patch review gate agent | Owns the process page and its CI check: An AST diff, a test or a contract, and a lint clean run. |
| [Incident process agent](process-incident-process-agent.md) | Incident process agent | Owns the process page and its CI check: Severity levels, the owner, the postmortem within five days. |
| [Document index rule agent](process-docs-index-rule-agent.md) | Document index rule agent | Owns the process page and its CI check: Every folder has an INDEX.md generated from the file headers. |
| [Multi-target compilers: prior art agent](research-multi-target-compilers-agent.md) | Multi-target compilers: prior art agent | Owns the research note: Haxe, Kotlin Multiplatform, GraalVM and TypeScript: what each shares and what it gives up. |
| [Token economics of code generation agent](research-token-economics-agent.md) | Token economics of code generation agent | Owns the research note: Measured token counts per line for six languages and the ratio to Setu. |
| [Diagnostic design for machine readers agent](research-diagnostic-design-agent.md) | Diagnostic design for machine readers agent | Owns the research note: What makes an error message actionable for a model: code, cause, fix, example. |
| [Context compression for codebases agent](research-context-compression-agent.md) | Context compression for codebases agent | Owns the research note: Summaries, AST digests and retrieval: three approaches and their measured savings. |
| [Agent handoff protocols agent](research-agent-protocols-agent.md) | Agent handoff protocols agent | Owns the research note: MCP, A2A and the simpler typed-payload alternative. |
| [Effect systems in practice agent](research-effect-systems-agent.md) | Effect systems in practice agent | Owns the research note: Koka, Eff and algebraic effects in Rust libraries; what transfers to a practical language. |
| [Lightweight ownership checking agent](research-borrow-checking-light-agent.md) | Lightweight ownership checking agent | Owns the research note: Ownership without named lifetimes: the rules and the cases they reject. |
| [IR design trade-offs agent](research-ir-design-agent.md) | IR design trade-offs agent | Owns the research note: Typed SSA versus tree IR for a multi-target compiler. |
| [Structured concurrency agent](research-structured-concurrency-agent.md) | Structured concurrency agent | Owns the research note: Task groups in Kotlin, Java and Swift, and the cancellation rules they share. |
| [The WebAssembly component model agent](research-wasm-component-model-agent.md) | The WebAssembly component model agent | Owns the research note: How a WASI target could carry the Setu runtime. |
| [Source maps across languages agent](research-source-maps-agent.md) | Source maps across languages agent | Owns the research note: The source map format and how to rewrite a Python traceback. |
| [The cost of verification agent](research-verification-cost-agent.md) | The cost of verification agent | Owns the research note: What a proof obligation costs per function and when to skip it. |
| [Evaluating LLM code output agent](research-llm-code-evals-agent.md) | Evaluating LLM code output agent | Owns the research note: How to score a generated program: compile, test, property, review. |
| [Schema-typed model calls agent](research-schema-validation-agent.md) | Schema-typed model calls agent | Owns the research note: Structured output, repair loops and the failure modes of each. |
| [Differential testing of compilers agent](research-differential-testing-agent.md) | Differential testing of compilers agent | Owns the research note: Random program generation and the oracle problem. |
| [Mutation testing a type checker agent](research-mutation-testing-agent.md) | Mutation testing a type checker agent | Owns the research note: What faults to inject and what the score means. |
| [Incremental compilation techniques agent](research-incremental-compilation-agent.md) | Incremental compilation techniques agent | Owns the research note: Query graphs, early cutoff and content hashing. |
| [Memory models across targets agent](research-garbage-collection-mapping-agent.md) | Memory models across targets agent | Owns the research note: GC, ARC and ownership: one source, three memory models. |
| [Portable standard libraries agent](research-stdlib-portability-agent.md) | Portable standard libraries agent | Owns the research note: How Haxe and Kotlin design a library that works on many targets. |
| [Error message research agent](research-error-message-research-agent.md) | Error message research agent | Owns the research note: What studies say about fix-first messages and example-driven errors. |
| [Tokenizers and code agent](research-llm-tokenizers-code-agent.md) | Tokenizers and code agent | Owns the research note: Why punctuation-heavy syntax costs more tokens and how to design for it. |
| [Numeric type mapping agent](research-numeric-types-agent.md) | Numeric type mapping agent | Owns the research note: int64, double and decimal across six targets, and where precision is lost. |
| [Async models compared agent](research-async-mapping-agent.md) | Async models compared agent | Owns the research note: Promises, asyncio, virtual threads, goroutines: the common subset. |
| [Package resolution agent](research-package-resolution-agent.md) | Package resolution agent | Owns the research note: PubGrub and the version solving algorithm. |
| [Formatter design agent](research-formatter-design-agent.md) | Formatter design agent | Owns the research note: Wadler-style pretty printing and round-trip guarantees. |
| [LSP for agents agent](research-lsp-for-agents-agent.md) | LSP for agents agent | Owns the research note: Which LSP features an agent actually uses and which are noise. |
| [Grammar in a model prompt agent](research-grammar-prompting-agent.md) | Grammar in a model prompt agent | Owns the research note: How many tokens a compact EBNF costs and whether it helps. |
| [Replay debugging agent](research-replay-debugging-agent.md) | Replay debugging agent | Owns the research note: Recording effects to replay a failing run. |
| [Compiler cost models agent](research-cost-models-agent.md) | Compiler cost models agent | Owns the research note: Estimating runtime cost per construct and reporting it in diagnostics. |
| [Open questions agent](research-open-questions-agent.md) | Open questions agent | Owns the research note: The ten questions this plan does not answer yet, with the owner of each. |
| [lang group lead](lead-lang-agent.md) | lang group lead | Leads the lang group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [pass group lead](lead-pass-agent.md) | pass group lead | Leads the pass group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [ir group lead](lead-ir-agent.md) | ir group lead | Leads the ir group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [opt group lead](lead-opt-agent.md) | opt group lead | Leads the opt group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [std group lead](lead-std-agent.md) | std group lead | Leads the std group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [backend group lead](lead-backend-agent.md) | backend group lead | Leads the backend group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [conform group lead](lead-conform-agent.md) | conform group lead | Leads the conform group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [diag group lead](lead-diag-agent.md) | diag group lead | Leads the diag group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [verify group lead](lead-verify-agent.md) | verify group lead | Leads the verify group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [test group lead](lead-test-agent.md) | test group lead | Leads the test group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [process group lead](lead-process-agent.md) | process group lead | Leads the process group: assigns unit owners, reviews their output and escalates to the orchestrator. |
| [research group lead](lead-research-agent.md) | research group lead | Leads the research group: assigns unit owners, reviews their output and escalates to the orchestrator. |

---

[Back to the master index](../INDEX.md)
