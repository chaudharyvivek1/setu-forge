# Architecture decision records

**Folder:** `07-engineering/adr` | **Documents:** 90

| Document | Title | Summary |
|---|---|---|
| [ADR-001: Language name and file extension](adr-001.md) | ADR-001: Language name and file extension | Name the language Setu; source files use .setu; the compiler binary is setuc. |
| [ADR-002: Compile to source, not to bytecode](adr-002.md) | ADR-002: Compile to source, not to bytecode | Setu compiles to source in each target language rather than to its own bytecode. |
| [ADR-003: One semantics across targets](adr-003.md) | ADR-003: One semantics across targets | A construct that a target cannot express is a compile error, never a silent change. |
| [ADR-004: Bracket generics](adr-004.md) | ADR-004: Bracket generics | Type parameters use square brackets, not angle brackets. |
| [ADR-005: Explicit return types on functions](adr-005.md) | ADR-005: Explicit return types on functions | Function signatures always write the return type. |
| [ADR-006: No implicit numeric conversion](adr-006.md) | ADR-006: No implicit numeric conversion | int and float never convert implicitly. |
| [ADR-007: Option instead of null](adr-007.md) | ADR-007: Option instead of null | Absence is T?; null exists only at the FFI boundary. |
| [ADR-008: Result instead of exceptions](adr-008.md) | ADR-008: Result instead of exceptions | Errors are Result values inside Setu; throws exists for the boundary. |
| [ADR-009: Effect tracking](adr-009.md) | ADR-009: Effect tracking | Functions declare their effects; the checker enforces the declaration. |
| [ADR-010: Capabilities in the manifest](adr-010.md) | ADR-010: Capabilities in the manifest | The manifest lists the effects the program may use; the linker rejects more. |
| [ADR-011: Exhaustive match](adr-011.md) | ADR-011: Exhaustive match | Every match must cover every case. |
| [ADR-012: No wildcard imports](adr-012.md) | ADR-012: No wildcard imports | Imports list the items they use. |
| [ADR-013: SIR as the single middle end](adr-013.md) | ADR-013: SIR as the single middle end | One typed IR is shared by every backend. |
| [ADR-014: SIR verifier runs on every compile](adr-014.md) | ADR-014: SIR verifier runs on every compile | The verifier checks IR invariants before any backend sees the IR. |
| [ADR-015: Output re-parse check](adr-015.md) | ADR-015: Output re-parse check | Each backend re-parses its own output with the target parser in CI. |
| [ADR-016: Deterministic output](adr-016.md) | ADR-016: Deterministic output | No timestamps, no unordered iteration, no random names in the output. |
| [ADR-017: Source maps for every backend](adr-017.md) | ADR-017: Source maps for every backend | Every backend emits a source map back to the Setu position. |
| [ADR-018: Diagnostic codes are stable](adr-018.md) | ADR-018: Diagnostic codes are stable | A code such as E4102 never changes meaning. |
| [ADR-019: Every diagnostic carries cause and fix](adr-019.md) | ADR-019: Every diagnostic carries cause and fix | The renderer requires both fields; the build fails on an empty field. |
| [ADR-020: Diagnostics as JSON and SARIF](adr-020.md) | ADR-020: Diagnostics as JSON and SARIF | The compiler emits text, JSON and SARIF from the same record. |
| [ADR-021: Module summary as a first-class output](adr-021.md) | ADR-021: Module summary as a first-class output | The compiler emits a compact JSON summary with a source hash. |
| [ADR-022: Summary hash is the cache key](adr-022.md) | ADR-022: Summary hash is the cache key | A summary carries the hash of the source it describes. |
| [ADR-023: Context packs are hashed](adr-023.md) | ADR-023: Context packs are hashed | A pack's hash covers its content and the model id. |
| [ADR-024: Agent blocks are language syntax](adr-024.md) | ADR-024: Agent blocks are language syntax | agent and task are keywords, not library types. |
| [ADR-025: Budgets are checked by the runtime](adr-025.md) | ADR-025: Budgets are checked by the runtime | The compiler checks the budget is a positive constant; the runtime enforces it. |
| [ADR-026: Handoff payloads are typed](adr-026.md) | ADR-026: Handoff payloads are typed | A handoff names the target agent and the payload type is checked. |
| [ADR-027: LLM calls are schema-typed](adr-027.md) | ADR-027: LLM calls are schema-typed | llm[T] validates the reply against T before binding it. |
| [ADR-028: Retry is code, not prompt](adr-028.md) | ADR-028: Retry is code, not prompt | Retry policy is a language construct with a bound. |
| [ADR-029: Traces join runs to costs](adr-029.md) | ADR-029: Traces join runs to costs | Every model call and tool call is recorded in a span. |
| [ADR-030: Policies are declarative](adr-030.md) | ADR-030: Policies are declarative | Guardrails are declared in the agent block and enforced by the runtime. |
| [ADR-031: Standard library in Setu, with FFI shims](adr-031.md) | ADR-031: Standard library in Setu, with FFI shims | The standard library is written in Setu; only the shims are per target. |
| [ADR-032: Sixty stdlib modules planned, twenty-two in v1.0](adr-032.md) | ADR-032: Sixty stdlib modules planned, twenty-two in v1.0 | The module list is fixed; the rest carry a phase tag. |
| [ADR-033: No operator overloading except traits](adr-033.md) | ADR-033: No operator overloading except traits | Operators map to traits; a type opts in by implementing them. |
| [ADR-034: Methods live in impl blocks](adr-034.md) | ADR-034: Methods live in impl blocks | No methods inside struct bodies. |
| [ADR-035: Attributes are checked strictly](adr-035.md) | ADR-035: Attributes are checked strictly | An unknown attribute is an error. |
| [ADR-036: Macros are hygienic](adr-036.md) | ADR-036: Macros are hygienic | Macro expansion renames temporaries. |
| [ADR-037: No macros that perform IO](adr-037.md) | ADR-037: No macros that perform IO | Macro bodies are pure. |
| [ADR-038: Formatter is part of the compiler](adr-038.md) | ADR-038: Formatter is part of the compiler | The formatter shares the CST with the parser. |
| [ADR-039: Formatter round-trip is a test](adr-039.md) | ADR-039: Formatter round-trip is a test | Every corpus file must survive format and reparse unchanged. |
| [ADR-040: Incremental compilation by query graph](adr-040.md) | ADR-040: Incremental compilation by query graph | Passes are queries keyed by content hash. |
| [ADR-041: Incremental target: under 200 ms](adr-041.md) | ADR-041: Incremental target: under 200 ms | The rebuild budget is a hard target for a 50k-line project. |
| [ADR-042: Conformance corpus is the release gate](adr-042.md) | ADR-042: Conformance corpus is the release gate | No backend ships without a green conformance run. |
| [ADR-043: Differential fuzzing compares backends](adr-043.md) | ADR-043: Differential fuzzing compares backends | Random programs are compiled to two targets and compared. |
| [ADR-044: Error escape rate is a published metric](adr-044.md) | ADR-044: Error escape rate is a published metric | The team measures programs that pass the compiler but fail a type-level test. |
| [ADR-045: Borrow checking is limited to values](adr-045.md) | ADR-045: Borrow checking is limited to values | References to locals cannot escape their scope; there are no named lifetimes. |
| [ADR-046: Concurrency is structured](adr-046.md) | ADR-046: Concurrency is structured | A task cannot outlive its task group. |
| [ADR-047: Cancellation is a value, not an exception](adr-047.md) | ADR-047: Cancellation is a value, not an exception | A cancelled task returns an Err. |
| [ADR-048: Lock order is declared per type](adr-048.md) | ADR-048: Lock order is declared per type | The checker rejects a cycle in the declared order. |
| [ADR-049: Time and randomness are effects](adr-049.md) | ADR-049: Time and randomness are effects | Reading the clock or a random number requires an effect. |
| [ADR-050: Testing framework is in the standard library](adr-050.md) | ADR-050: Testing framework is in the standard library | @test, assert_eq, fixtures and handlers ship with the compiler. |
| [ADR-051: Property testing is in the standard library](adr-051.md) | ADR-051: Property testing is in the standard library | for_all, gen and shrink ship with the test module. |
| [ADR-052: Doc comments are compiled](adr-052.md) | ADR-052: Doc comments are compiled | A code block in a doc comment is compiled as a test. |
| [ADR-053: Docs are Markdown files in the repo](adr-053.md) | ADR-053: Docs are Markdown files in the repo | One file per concept, linked by relative paths. |
| [ADR-054: The docs set is indexed by a generated INDEX.md](adr-054.md) | ADR-054: The docs set is indexed by a generated INDEX.md | The index is generated and link-checked on every build. |
| [ADR-055: One document per diagnostic code](adr-055.md) | ADR-055: One document per diagnostic code | Each of the 320 codes has a page with cause, fix and example. |
| [ADR-056: One document per language construct](adr-056.md) | ADR-056: One document per language construct | Each construct has a reference page with syntax, rules and lowering. |
| [ADR-057: The grammar file is the single source](adr-057.md) | ADR-057: The grammar file is the single source | Parser tables and the formatter read one grammar file. |
| [ADR-058: Sub-agents have one job each](adr-058.md) | ADR-058: Sub-agents have one job each | Each sub-agent owns one pass, one backend or one document set. |
| [ADR-059: Work packages are one engineer-week or less](adr-059.md) | ADR-059: Work packages are one engineer-week or less | A larger item is split before it is scheduled. |
| [ADR-060: Every work package has an acceptance test](adr-060.md) | ADR-060: Every work package has an acceptance test | A package without a test is not done. |
| [ADR-061: Phase gates are three checks](adr-061.md) | ADR-061: Phase gates are three checks | Corpus green, diagnostic precision above 95%, docs regenerated. |
| [ADR-062: Three stable targets first](adr-062.md) | ADR-062: Three stable targets first | JavaScript, Python and TypeScript ship first. |
| [ADR-063: New backend needs an owner](adr-063.md) | ADR-063: New backend needs an owner | A backend is added only with a named maintainer. |
| [ADR-064: Toolchain versions are pinned](adr-064.md) | ADR-064: Toolchain versions are pinned | Each backend pins its target toolchain version. |
| [ADR-065: Public API stability policy](adr-065.md) | ADR-065: Public API stability policy | Breaking changes need an ADR, a migration note and a deprecation cycle. |
| [ADR-066: Deprecation is a warning for two releases](adr-066.md) | ADR-066: Deprecation is a warning for two releases | A deprecated item warns for two minor releases, then is removed. |
| [ADR-067: Escape hatch rate is a lint and a metric](adr-067.md) | ADR-067: Escape hatch rate is a lint and a metric | Every unsafe, extern and @backend is counted in the module report. |
| [ADR-068: No network at compile time](adr-068.md) | ADR-068: No network at compile time | The compiler never fetches during a build; dependencies are resolved before it. |
| [ADR-069: Build scripts are sandboxed](adr-069.md) | ADR-069: Build scripts are sandboxed | A build script may write only under build/ and only read the package. |
| [ADR-070: The compiler is written in Setu after phase 3](adr-070.md) | ADR-070: The compiler is written in Setu after phase 3 | The compiler bootstraps to Setu once the language is stable enough. |
| [ADR-071: Long tasks are the primary design case](adr-071.md) | ADR-071: Long tasks are the primary design case | Every reliability feature is justified by a 200-step task, not by a 5-step one. |
| [ADR-072: A task has a ledger](adr-072.md) | ADR-072: A task has a ledger | The ledger is written before the first edit and is the unit of review. |
| [ADR-073: A ledger line is verified or dropped, never left applied](adr-073.md) | ADR-073: A ledger line is verified or dropped, never left applied | Completion requires every line in a terminal state. |
| [ADR-074: Checkpoints at every verified step](adr-074.md) | ADR-074: Checkpoints at every verified step | The runtime writes a checkpoint after each verified ledger line. |
| [ADR-075: Handoff payload is capped at 1500 tokens](adr-075.md) | ADR-075: Handoff payload is capped at 1500 tokens | The handoff is the checkpoint plus the next step, nothing more. |
| [ADR-076: Assumptions expire](adr-076.md) | ADR-076: Assumptions expire | Each assumption records what would invalidate it and is re-checked when that happens. |
| [ADR-077: A behaviour change needs a test or a contract](adr-077.md) | ADR-077: A behaviour change needs a test or a contract | The patch gate rejects a behaviour change with neither. |
| [ADR-078: Gates stop the task](adr-078.md) | ADR-078: Gates stop the task | A failed gate stops the next step; the recovery playbook says what to do. |
| [ADR-079: The mistake budget is three](adr-079.md) | ADR-079: The mistake budget is three | Three failed gates stop the task and produce a report. |
| [ADR-080: Steps are atomic and roll back](adr-080.md) | ADR-080: Steps are atomic and roll back | A failed check reverts to the last checkpoint instead of repairing in place. |
| [ADR-081: The summary hash is checked before every read](adr-081.md) | ADR-081: The summary hash is checked before every read | A stale summary is recomputed, never reused. |
| [ADR-082: The patch gate is a tool, not a prompt](adr-082.md) | ADR-082: The patch gate is a tool, not a prompt | Its verdict is a deterministic function of the diff and the ledger. |
| [ADR-083: Every fixed bug becomes a corpus case](adr-083.md) | ADR-083: Every fixed bug becomes a corpus case | Regression memory is the corpus; a fixed bug is a permanent case. |
| [ADR-084: Edge-case corpus of 60 inputs](adr-084.md) | ADR-084: Edge-case corpus of 60 inputs | Every function taking a list, number or string is tested on the same 60 inputs. |
| [ADR-085: One agent owns one document](adr-085.md) | ADR-085: One agent owns one document | Each of the 2,000+ documents has exactly one owner agent. |
| [ADR-086: The agent fleet is hierarchical](adr-086.md) | ADR-086: The agent fleet is hierarchical | Orchestrator, then group leads, then unit owners. |
| [ADR-087: Unit-owner agents do not plan](adr-087.md) | ADR-087: Unit-owner agents do not plan | A unit owner executes one document or one pass; planning belongs to the orchestrator. |
| [ADR-088: Every agent has a typed handoff](adr-088.md) | ADR-088: Every agent has a typed handoff | A handoff names the target agent and the payload type. |
| [ADR-089: Agent budgets are set per group](adr-089.md) | ADR-089: Agent budgets are set per group | Each group has a default budget; a unit owner may not exceed it. |
| [ADR-090: The fleet size follows the document set](adr-090.md) | ADR-090: The fleet size follows the document set | One owner per document, generated from the same data as the documents. |

---

[Back to the master index](../../INDEX.md)
