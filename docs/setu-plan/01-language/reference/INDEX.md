# Language reference: one page per construct

**Folder:** `01-language/reference` | **Documents:** 123

| Document | Title | Summary |
|---|---|---|
| [Integer literals](int-literal.md) | Integer literals | Integers are written in decimal, hex (0x), binary (0b) or octal (0o) with underscore separators. |
| [Float literals](float-literal.md) | Float literals | Floats are IEEE-754 double precision |
| [String literals](string-literal.md) | String literals | Strings are immutable UTF-8 sequences with C-style escapes and interpolation with {expr}. |
| [Template strings](template-string.md) | Template strings | A string literal may embed expressions inside braces; the expression is type-checked. |
| [Raw strings](raw-string.md) | Raw strings | Raw strings skip escape processing; triple quotes hold multi-line text with the common indent stripped. |
| [Boolean literals](bool-literal.md) | Boolean literals | true and false are the only boolean values |
| [Null and Option](null-literal.md) | Null and Option | Setu has no untyped null |
| [List literals](list-literal.md) | List literals | Lists are ordered, growable and homogeneous |
| [Map literals](map-literal.md) | Map literals | Maps are insertion-ordered key to value tables with typed keys and values. |
| [Set literals](set-literal.md) | Set literals | Sets are unordered collections of hashable values with O(1) membership test. |
| [Tuple literals](tuple-literal.md) | Tuple literals | Tuples are fixed-length, heterogeneous product types with positional access only. |
| [Range literals](range-literal.md) | Range literals | Ranges are half-open [start, end) by default and inclusive with ..=. |
| [Operator precedence and associativity](operator-precedence.md) | Operator precedence and associativity | Precedence follows the table in grammar/operators.md: unary, then *, then +, then comparison, then and, then or. |
| [Pipe operator](pipe-operator.md) | Pipe operator | The pipe passes the left value as the first argument of the right call |
| [Primitive types](primitive-types.md) | Primitive types | The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit. |
| [Local type inference](type-inference.md) | Local type inference | let infers from the initialiser |
| [Struct types](struct-type.md) | Struct types | Structs are nominal product types with named fields |
| [Enum and sum types](enum-type.md) | Enum and sum types | Enums are tagged unions: each case may carry a payload |
| [Union types](union-type.md) | Union types | A union is an untagged choice |
| [Optional types](optional-type.md) | Optional types | T? is sugar for Option[T] |
| [Result types](result-type.md) | Result types | Result[T, E] carries a success value or a typed error |
| [Generic types](generic-type.md) | Generic types | Type parameters are declared in brackets after the name and are always explicit at call sites when ambiguous. |
| [Type aliases](type-alias.md) | Type aliases | Aliases name an existing type without creating a new one |
| [Opaque types](opaque-type.md) | Opaque types | An opaque type hides its representation outside its defining module |
| [Traits and interfaces](trait-interface.md) | Traits and interfaces | A trait is a set of method signatures a type may implement |
| [Type parameter bounds](type-parameters.md) | Type parameter bounds | A bound restricts the type parameter to types that implement the named trait. |
| [Type narrowing](type-narrowing.md) | Type narrowing | is and match narrow a union or optional to the matched member inside the branch. |
| [Unit type](unit-type.md) | Unit type | unit is the type of an expression with no value |
| [Never type](never-type.md) | Never type | never is the type of an expression that does not return: panic, throw, or an infinite loop. |
| [Collection types](collection-types.md) | Collection types | The standard collections are list, map, set, queue and deque, each with a documented complexity table. |
| [Immutable let bindings](let-binding.md) | Immutable let bindings | let introduces an immutable binding |
| [Mutable bindings](mut-binding.md) | Mutable bindings | mut allows reassignment |
| [Compile-time constants](const.md) | Compile-time constants | const values are evaluated at compile time and must be pure |
| [Function declarations](function-decl.md) | Function declarations | Functions are declared with fn, typed parameters and an explicit return type |
| [Methods and self](method-decl.md) | Methods and self | Methods live in an impl block for a type |
| [Module declaration](module-decl.md) | Module declaration | Every file starts with one module declaration that fixes its import path. |
| [Imports and exports](import-export.md) | Imports and exports | Imports name the items they use |
| [Namespaces and qualified names](namespace.md) | Namespaces and qualified names | Names are qualified by module path with dots |
| [Visibility modifiers](visibility.md) | Visibility modifiers | Items are module-private unless marked pub |
| [Attributes](attribute.md) | Attributes | Attributes attach metadata to a declaration |
| [Extern declarations](extern-decl.md) | Extern declarations | extern declares a foreign function with a Setu signature |
| [Macro declarations](macro-decl.md) | Macro declarations | Macros are hygienic, compile-time functions over syntax that return an expression. |
| [if / else](if-else.md) | if / else | The condition must be bool |
| [if as an expression](if-expression.md) | if as an expression | An if used as a value must have an else, and both branches must have the same type. |
| [match expressions](match-expression.md) | match expressions | match is exhaustive: the compiler proves that every case is covered and rejects a missing one. |
| [for loops](for-loop.md) | for loops | for iterates any Iterable |
| [while loops](while-loop.md) | while loops | while repeats while the condition is true |
| [break and continue](loop-control.md) | break and continue | break leaves the innermost loop; continue skips to the next iteration. |
| [Labelled loops](labelled-break.md) | Labelled loops | A label names a loop so an inner loop can break or continue the outer one. |
| [Return](return.md) | Return | return leaves the enclosing function |
| [Throw and panic](throw.md) | Throw and panic | throw raises a typed error inside a function declared throws E |
| [try and catch](try-catch.md) | try and catch | try runs a block and catches the listed error types |
| [defer](defer.md) | defer | defer runs the expression when the enclosing block exits, in reverse order of declaration. |
| [Guard clauses](guard-clause.md) | Guard clauses | guard unwraps an optional or a Result and exits early on the else branch, which must diverge. |
| [Comprehensions](comprehension.md) | Comprehensions | A comprehension builds a list, set or map from an iterable with an optional filter. |
| [Closures](closures.md) | Closures | A closure captures its environment by value; mut capture needs an explicit capture clause. |
| [Default arguments](default-args.md) | Default arguments | Default values must be compile-time constants and are evaluated at each call. |
| [Named arguments](named-args.md) | Named arguments | Call sites may name arguments, which must match the declaration |
| [Variadic parameters](variadics.md) | Variadic parameters | A variadic parameter collects the remaining arguments into a list. |
| [Overloading](overloading.md) | Overloading | Overloads are resolved by argument count and type at compile time |
| [Higher-order functions](higher-order.md) | Higher-order functions | Functions are values |
| [Recursion and tail calls](recursion.md) | Recursion and tail calls | Recursion is unrestricted |
| [Inline functions](inline.md) | Inline functions | inline requests inlining at the call site |
| [Async functions](async-fn.md) | Async functions | async marks a function that may suspend |
| [Generators](generators.md) | Generators | A function containing yield returns an Iterator |
| [Error values](error-values.md) | Error values | Errors are returned as Result values |
| [panic and abort](panic.md) | panic and abort | panic stops the program |
| [Error propagation with ?](propagation.md) | Error propagation with ? | The ? operator returns early with the error when the value is Err, and unwraps the Ok value otherwise. |
| [Error type hierarchy](error-types.md) | Error type hierarchy | Error types compose through an enum |
| [Assertions](assertions.md) | Assertions | assert checks a condition in debug builds and is removed in release builds unless @assert_always is set. |
| [Contracts](contracts.md) | Contracts | requires and ensures state pre- and post-conditions the verifier may prove or check at runtime. |
| [Checked exceptions at the boundary](checked-boundary.md) | Checked exceptions at the boundary | A function marked throws E may throw E |
| [Diagnostic annotations](diagnostic-annotation.md) | Diagnostic annotations | A diagnostic annotation attaches a compiler diagnostic to a specific source location. |
| [spawn](spawn.md) | spawn | spawn starts a task and returns a Task[T] handle |
| [Channels](channels.md) | Channels | Channels are typed, buffered or unbuffered queues with send and recv. |
| [Mutex](mutex.md) | Mutex | A mutex guards a value |
| [Atomics](atomic.md) | Atomics | Atomics provide lock-free read-modify-write on int, bool and pointer-sized values. |
| [select](select.md) | select | select waits for the first ready channel operation, optionally with a timeout or a default. |
| [Timeouts](timeout.md) | Timeouts | timeout runs a block and cancels it if it exceeds the given duration. |
| [Cancellation](cancellation.md) | Cancellation | A CancelToken lets a caller stop a task |
| [Shared state](shared-state.md) | Shared state | Shared[T] is an atomically reference-counted value that may be sent between tasks. |
| [Task groups](task-groups.md) | Task groups | A task group waits for all children; if one fails the rest are cancelled and the first error is returned. |
| [await](await.md) | await | await suspends the current task until the future resolves, then yields its value or error. |
| [Parallel for](parallel-for.md) | Parallel for | par for runs the iterations in parallel and waits for all of them to finish. |
| [Actors](actor.md) | Actors | An actor owns its state and processes one message at a time, which removes data races by construction. |
| [Effect declarations](effect-decl.md) | Effect declarations | An effect declares a set of operations a function may perform |
| [Pure and impure functions](purity.md) | Pure and impure functions | A pure function has no effects and returns the same result for the same arguments. |
| [IO effect](io-effect.md) | IO effect | io covers console and file descriptor access |
| [Async effect](async-effect.md) | Async effect | async marks a function that may suspend |
| [Network effect](network-effect.md) | Network effect | net covers all socket access |
| [Filesystem effect](fs-effect.md) | Filesystem effect | fs covers reading and writing files |
| [Database effect](db-effect.md) | Database effect | db covers database access through a declared connection |
| [Randomness effect](random-effect.md) | Randomness effect | random covers random number generation |
| [Time effect](time-effect.md) | Time effect | time covers the wall clock and timers |
| [Effect handlers](effect-handlers.md) | Effect handlers | handle installs an implementation for the effects named in the block. |
| [Package manifest](package-manifest.md) | Package manifest | setu.toml declares the package name, version, targets and dependencies. |
| [Module resolution](module-resolution.md) | Module resolution | A module path maps to a file under src/, with one module per file and one package per directory tree. |
| [Version constraints](version-constraints.md) | Version constraints | Dependencies use semantic version ranges |
| [Workspaces](workspace.md) | Workspaces | A workspace groups packages that are built and tested together with one lock file. |
| [Build scripts](build-script.md) | Build scripts | A build script may generate source files and set build flags, but may not modify the compiler. |
| [Conditional compilation](conditional-compilation.md) | Conditional compilation | when selects code by target, OS, architecture or a named feature flag. |
| [The prelude](prelude.md) | The prelude | A small prelude is imported into every module |
| [Capability declaration](capabilities.md) | Capability declaration | The manifest lists the effects the program may use |
| [Compile-time evaluation](comptime.md) | Compile-time evaluation | comptime marks a function that the compiler may evaluate during compilation. |
| [Derive](derive.md) | Derive | derive generates the listed trait implementations from the type's fields. |
| [quote and unquote](quote-unquote.md) | quote and unquote | quote builds a syntax tree; $ splices a value or a tree into it at expansion time. |
| [Type-level functions](type-functions.md) | Type-level functions | Type aliases with parameters act as functions on types and are expanded at compile time. |
| [Reflection](reflection.md) | Reflection | Reflection exposes field names and types of a struct at compile time and, for derived traits, at runtime. |
| [Codegen attributes](codegen-attributes.md) | Codegen attributes | Codegen attributes influence the emitted code without changing semantics. |
| [Macro hygiene](macro-hygiene.md) | Macro hygiene | Temporaries introduced by a macro are renamed to avoid clashing with the caller's names. |
| [Lint directives](lint-directives.md) | Lint directives | Lint directives silence or add a diagnostic at a precise location |
| [Agent blocks](agent-block.md) | Agent blocks | agent declares a bounded unit of work with declared tools, a budget and typed entry points. |
| [Task blocks](task-block.md) | Task blocks | task is an agent entry point written as a pipeline of steps with a typed input and output. |
| [Tool bindings](tool-binding.md) | Tool bindings | tool binds a capability to a typed function signature |
| [Prompt templates](prompt-template.md) | Prompt templates | prompt is a typed template with named inputs |
| [Context packs](context-pack.md) | Context packs | A context pack is a named, budgeted bundle of inputs passed to a model call. |
| [Budget guards](budget-guard.md) | Budget guards | budget caps the tokens, calls and wall time an agent or task may consume. |
| [Memory store](memory-store.md) | Memory store | memory declares a typed store an agent may read and write between runs. |
| [Handoff protocol](handoff.md) | Handoff protocol | handoff passes a typed payload to another agent and records the handoff edge in the trace. |
| [Schema-typed model calls](llm-call.md) | Schema-typed model calls | llm[T] calls a model and validates the reply against type T before the value is bound. |
| [Retry and repair policy](retry-policy.md) | Retry and repair policy | retry wraps a call with a bounded retry and a backoff; the policy is part of the code, not the prompt. |
| [Traces and telemetry](telemetry.md) | Traces and telemetry | trace marks a span; every model call, tool call and handoff inside it is recorded with its cost. |
| [Guardrails and policy](guardrail.md) | Guardrails and policy | policy states what an agent must not do |

---

[Back to the master index](../../INDEX.md)
