# Test plan

**Folder:** `08-testing` | **Documents:** 70

| Document | Title | Summary |
|---|---|---|
| [T-001 - Lexer token coverage](T-001.md) | T-001 - Lexer token coverage | Every token type has a positive and a negative case. |
| [T-002 - Lexer span accuracy](T-002.md) | T-002 - Lexer span accuracy | Every token's byte span matches the source slice. |
| [T-003 - Lexer error recovery](T-003.md) | T-003 - Lexer error recovery | A bad token produces one diagnostic and the lexer continues. |
| [T-004 - Parser precedence table](T-004.md) | T-004 - Parser precedence table | Every precedence pair has an expression that distinguishes it. |
| [T-005 - Parser error recovery](T-005.md) | T-005 - Parser error recovery | One syntax error does not produce a cascade of ten. |
| [T-006 - CST losslessness](T-006.md) | T-006 - CST losslessness | Concatenating the CST leaves the source bytes unchanged. |
| [T-007 - Formatter round-trip](T-007.md) | T-007 - Formatter round-trip | format(parse(x)) parses to the same tree. |
| [T-008 - Name resolution scope rules](T-008.md) | T-008 - Name resolution scope rules | Shadowing, hoisting and visibility each have cases. |
| [T-009 - Type inference cases](T-009.md) | T-009 - Type inference cases | One case per inference rule in the spec. |
| [T-010 - Type error messages](T-010.md) | T-010 - Type error messages | Each E40xx code has a golden message file. |
| [T-011 - Exhaustiveness proof cases](T-011.md) | T-011 - Exhaustiveness proof cases | Complete, incomplete and unreachable match cases. |
| [T-012 - Borrow checker cases](T-012.md) | T-012 - Borrow checker cases | Move, double move, borrow outlives owner. |
| [T-013 - Effect inference cases](T-013.md) | T-013 - Effect inference cases | One case per effect rule and per handler rule. |
| [T-014 - Contract checking cases](T-014.md) | T-014 - Contract checking cases | A violated pre-condition fails at runtime with the clause text. |
| [T-015 - SIR verifier invariants](T-015.md) | T-015 - SIR verifier invariants | Random SIR trees are accepted or rejected consistently. |
| [T-016 - SIR round-trip](T-016.md) | T-016 - SIR round-trip | Print and re-parse SIR yields the same tree. |
| [T-017 - Monomorphiser termination](T-017.md) | T-017 - Monomorphiser termination | A recursive generic hits the bound and reports it. |
| [T-018 - Closure conversion cases](T-018.md) | T-018 - Closure conversion cases | Captured by value, by move, and the escape error. |
| [T-019 - Drop placement on error paths](T-019.md) | T-019 - Drop placement on error paths | A defer runs when a function returns Err. |
| [T-020 - Async state machine cases](T-020.md) | T-020 - Async state machine cases | Await before, between and after a loop. |
| [T-021 - Match decision tree optimality](T-021.md) | T-021 - Match decision tree optimality | The tree depth matches the expected bound for the test patterns. |
| [T-022 - Inliner budget](T-022.md) | T-022 - Inliner budget | A function over the budget is not inlined and says why. |
| [T-023 - Const fold correctness](T-023.md) | T-023 - Const fold correctness | Folding a constant expression preserves its value. |
| [T-024 - CSE purity guard](T-024.md) | T-024 - CSE purity guard | An impure expression is never merged. |
| [T-025 - DCE safety](T-025.md) | T-025 - DCE safety | An impure call is never removed. |
| [T-026 - Escape analysis soundness](T-026.md) | T-026 - Escape analysis soundness | An allocation marked non-escaping is never observed after its scope. |
| [T-027 - Tail call conversion](T-027.md) | T-027 - Tail call conversion | A @tailcall function with 100k depth does not overflow the stack. |
| [T-028 - JS backend: expression coverage](T-028.md) | T-028 - JS backend: expression coverage | Every expression construct compiles and runs on node 20. |
| [T-029 - JS backend: numeric edge cases](T-029.md) | T-029 - JS backend: numeric edge cases | 2^53 boundaries, NaN, negative zero. |
| [T-030 - Python backend: expression coverage](T-030.md) | T-030 - Python backend: expression coverage | Every expression construct compiles and runs on CPython 3.12. |
| [T-031 - Python backend: Result shim](T-031.md) | T-031 - Python backend: Result shim | Result and ? behave identically to the JS backend. |
| [T-032 - TypeScript backend: tsc acceptance](T-032.md) | T-032 - TypeScript backend: tsc acceptance | Emitted TypeScript passes tsc --strict with no error. |
| [T-033 - Java backend: switch and sealed types](T-033.md) | T-033 - Java backend: switch and sealed types | Enum match lowers to a sealed switch with no fallthrough. |
| [T-034 - Go backend: error returns](T-034.md) | T-034 - Go backend: error returns | Every Result becomes an (T, error) return. |
| [T-035 - Rust backend: ownership mapping](T-035.md) | T-035 - Rust backend: ownership mapping | Shared and Mutex map to Arc and Mutex with no leak. |
| [T-036 - WASM backend: memory bounds](T-036.md) | T-036 - WASM backend: memory bounds | A string past the linear memory limit is an error, not a trap. |
| [T-037 - SQL backend: parameterisation](T-037.md) | T-037 - SQL backend: parameterisation | Every query is parameterised; no literal is inlined. |
| [T-038 - Cross-target stdout parity](T-038.md) | T-038 - Cross-target stdout parity | All stable targets print the same bytes for the corpus. |
| [T-039 - Cross-target error parity](T-039.md) | T-039 - Cross-target error parity | All stable targets return the same error code for the corpus. |
| [T-040 - Deterministic rebuild](T-040.md) | T-040 - Deterministic rebuild | Two builds of the same tree have identical hashes. |
| [T-041 - Incremental correctness](T-041.md) | T-041 - Incremental correctness | An incremental build equals a clean build for a random edit. |
| [T-042 - Incremental speed](T-042.md) | T-042 - Incremental speed | One-line edit in a 50k-line project under 200 ms. |
| [T-043 - Diagnostic precision sample](T-043.md) | T-043 - Diagnostic precision sample | 500 labelled diagnostics; 95% true positive. |
| [T-044 - Diagnostic actionability replay](T-044.md) | T-044 - Diagnostic actionability replay | An agent applies the fix unchanged in 80% of cases. |
| [T-045 - Token benchmark](T-045.md) | T-045 - Token benchmark | 40-turn task; the token saving target is met. |
| [T-046 - Agent budget enforcement](T-046.md) | T-046 - Agent budget enforcement | An agent over budget stops at the next step boundary. |
| [T-047 - Handoff payload check](T-047.md) | T-047 - Handoff payload check | A mismatched payload is a compile error. |
| [T-048 - LLM schema validation](T-048.md) | T-048 - LLM schema validation | A malformed reply is repaired once, then returned as Err. |
| [T-049 - Replay determinism](T-049.md) | T-049 - Replay determinism | A replayed run reproduces the same tool outputs. |
| [T-050 - Policy denial is terminal](T-050.md) | T-050 - Policy denial is terminal | A denied tool call stops the task and is not retried. |
| [T-051 - Ledger write before edit](T-051.md) | T-051 - Ledger write before edit | An edit without a ledger line is rejected by the gate. |
| [T-052 - Ledger terminal state](T-052.md) | T-052 - Ledger terminal state | Completion with an applied line is refused. |
| [T-053 - Checkpoint round-trip](T-053.md) | T-053 - Checkpoint round-trip | Write a checkpoint, read it, compare every field. |
| [T-054 - Checkpoint resume](T-054.md) | T-054 - Checkpoint resume | A resumed session has the same ledger and assumption state. |
| [T-055 - Assumption expiry](T-055.md) | T-055 - Assumption expiry | A changed file marks the dependent assumption stale. |
| [T-056 - Gate stop rule](T-056.md) | T-056 - Gate stop rule | No step starts after a failed gate. |
| [T-057 - Rollback hash](T-057.md) | T-057 - Rollback hash | After a rollback the tree hash equals the checkpoint hash. |
| [T-058 - Mistake budget](T-058.md) | T-058 - Mistake budget | The third failed gate stops the task. |
| [T-059 - Handoff token cap](T-059.md) | T-059 - Handoff token cap | A handoff payload over 1500 tokens is refused. |
| [T-060 - Stale summary refusal](T-060.md) | T-060 - Stale summary refusal | A mutated file invalidates its summary. |
| [T-061 - Duplicate helper detection](T-061.md) | T-061 - Duplicate helper detection | Two identical normalised bodies are reported. |
| [T-062 - Edge-case corpus coverage](T-062.md) | T-062 - Edge-case corpus coverage | Every function with a list input is tested on the 60 inputs. |
| [T-063 - Long-task benchmark](T-063.md) | T-063 - Long-task benchmark | The 200-step task completes and is scored. |
| [T-064 - Long-task replay](T-064.md) | T-064 - Long-task replay | A replay fails at the same step with the same message. |
| [T-065 - Owner coverage](T-065.md) | T-065 - Owner coverage | Every document in the set has an owner agent. |
| [T-066 - Owner uniqueness](T-066.md) | T-066 - Owner uniqueness | No agent owns two documents. |
| [T-067 - Fleet budget audit](T-067.md) | T-067 - Fleet budget audit | No unit owner exceeds its group budget in a benchmark run. |
| [T-068 - Patch span re-read](T-068.md) | T-068 - Patch span re-read | The patch gate re-reads the span before applying. |
| [T-069 - Ledger match ratio](T-069.md) | T-069 - Ledger match ratio | The final diff matches the ledger above 0.9. |
| [T-070 - Green test stability](T-070.md) | T-070 - Green test stability | A test green at one checkpoint is green at the next. |

---

[Back to the master index](../INDEX.md)
