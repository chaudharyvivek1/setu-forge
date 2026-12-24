# Verification claims and evidence

**Folder:** `06-verification` | **Documents:** 60

| Document | Title | Summary |
|---|---|---|
| [Type soundness claim](type-soundness.md) | Type soundness claim | A well-typed program does not get stuck at runtime. |
| [Exhaustiveness claim](exhaustiveness.md) | Exhaustiveness claim | Every match that the compiler accepts covers all cases. |
| [Effect safety claim](effect-safety.md) | Effect safety claim | A pure function performs no effect. |
| [Borrow safety claim](borrow-safety.md) | Borrow safety claim | No reference is used after its owner is dropped. |
| [Contract claim](contract-check.md) | Contract claim | A requires clause holds at every call in debug builds. |
| [SIR invariant claim](sir-invariants.md) | SIR invariant claim | Every SIR that reaches a backend passes the verifier. |
| [Output validity claim](output-parses.md) | Output validity claim | Emitted source parses in the target language. |
| [Cross-target parity claim](cross-target-parity.md) | Cross-target parity claim | Two stable backends produce the same observable result. |
| [Determinism claim](determinism.md) | Determinism claim | The same input produces byte-identical output. |
| [Replay claim](replay.md) | Replay claim | A recorded run reproduces exactly. |
| [Folding preserves value](fold-value.md) | Folding preserves value | Constant folding never changes the value of an expression. |
| [DCE keeps effects](dce-purity.md) | DCE keeps effects | Dead code elimination never removes an impure instruction. |
| [CSE merges only pure code](cse-purity.md) | CSE merges only pure code | Common subexpression elimination never merges an impure expression. |
| [Inlining preserves scope](inline-scope.md) | Inlining preserves scope | An inlined function sees the same bindings it saw before. |
| [Monomorphisation terminates](mono-termination.md) | Monomorphisation terminates | Generic instantiation always ends or reports a bound. |
| [Defer runs on error paths](drop-on-error.md) | Defer runs on error paths | A defer executes when the block exits through an error. |
| [Async state machine correctness](async-state.md) | Async state machine correctness | An await resumes exactly where it suspended. |
| [Lock order is acyclic](lock-order.md) | Lock order is acyclic | No two types declare a cycle in their lock order. |
| [Cancellation is observable](cancel-visible.md) | Cancellation is observable | A cancelled task returns an error, never silence. |
| [Budget stops the agent](budget-stop.md) | Budget stops the agent | An agent over budget stops at the next step boundary. |
| [Handoff payload matches](handoff-typed.md) | Handoff payload matches | A handoff payload has the target agent's input type. |
| [Model reply is validated](llm-schema.md) | Model reply is validated | A reply is bound only after it validates against T. |
| [Summary hash tracks source](summary-hash.md) | Summary hash tracks source | A summary is valid only for the source it describes. |
| [Pack hash covers content and model](pack-hash.md) | Pack hash covers content and model | Two different calls never share a pack hash. |
| [Diagnostic codes are stable](diagnostic-stable.md) | Diagnostic codes are stable | A code never changes meaning between releases. |
| [Fixes are applicable](fix-applies.md) | Fixes are applicable | A suggested fix can be applied unchanged. |
| [Diagnostic precision](precision-sample.md) | Diagnostic precision | At least 95% of emitted errors are true positives. |
| [Error escape rate](escape-rate.md) | Error escape rate | Fewer than 1 in 1000 accepted programs fail a type-level test. |
| [Incremental rebuild time](rebuild-time.md) | Incremental rebuild time | A one-line edit rebuilds in under 200 ms. |
| [Token saving](token-saving.md) | Token saving | A 40-turn task uses 55% fewer tokens than the baseline. |
| [Standard library parity](stdlib-parity.md) | Standard library parity | One stdlib implementation behaves the same on every target. |
| [Shim completeness](shim-complete.md) | Shim completeness | Every used feature has a shim on every stable target. |
| [Escape hatches are counted](unsafe-counted.md) | Escape hatches are counted | Every unsafe, extern and @backend appears in the module report. |
| [Least privilege](capability-least.md) | Least privilege | A program cannot use an effect its manifest does not grant. |
| [Doc examples compile](doc-example.md) | Doc examples compile | Every code block in the docs compiles. |
| [Docs links resolve](link-valid.md) | Docs links resolve | Every relative link in the docs set points to a real file. |
| [Grammar round-trip](grammar-rt.md) | Grammar round-trip | Formatting then parsing yields the same tree. |
| [CST losslessness](cst-lossless.md) | CST losslessness | The CST keeps every byte of the source. |
| [Mangled names are unique](name-mangle.md) | Mangled names are unique | No two items share a mangled name on any target. |
| [Source maps are complete](source-map.md) | Source maps are complete | Every generated range maps to a Setu range. |
| [Ledger completeness](ledger-complete.md) | Ledger completeness | A completed task has no ledger line in the applied state. |
| [Checkpoint resume](checkpoint-resume.md) | Checkpoint resume | A resumed session rebuilds the same ledger and assumption state. |
| [Assumption expiry fires](assumption-expiry.md) | Assumption expiry fires | An assumption is marked stale when a file in its expiry set changes. |
| [A failed gate stops the next step](gate-stops.md) | A failed gate stops the next step | No step starts after a failed gate. |
| [Rollback leaves a clean tree](rollback-clean.md) | Rollback leaves a clean tree | After a rollback the tree hash equals the checkpoint hash. |
| [Mistake budget stops the task](budget-three.md) | Mistake budget stops the task | Three failed gates stop the task and write the report. |
| [Handoff stays within the cap](handoff-size.md) | Handoff stays within the cap | A handoff payload is under 1500 tokens. |
| [Stale summary is refused](stale-summary-refused.md) | Stale summary is refused | A summary whose hash does not match is never used. |
| [Duplicate helpers are reported](duplicate-helper.md) | Duplicate helpers are reported | Two functions with the same normalised body are reported. |
| [Edge-case corpus is applied](edge-corpus.md) | Edge-case corpus is applied | Every function with a list, number or string input is tested on the 60 inputs. |
| [The 200-step benchmark runs](benchmark-200.md) | The 200-step benchmark runs | The benchmark completes and is scored on the four numbers. |
| [Replay reproduces a long failure](replay-exact.md) | Replay reproduces a long failure | A replayed long task fails at the same step with the same message. |
| [Every document has an owner](owner-coverage.md) | Every document has an owner | No document is missing an owner agent. |
| [No agent owns two documents](no-duplicate-owner.md) | No agent owns two documents | Each owner agent appears exactly once in the registry. |
| [Fleet budgets are enforced](fleet-budget.md) | Fleet budgets are enforced | No unit owner exceeds its group budget. |
| [No edit against a stale view](drift-zero.md) | No edit against a stale view | Every patch span is re-read before it is applied. |
| [Ledger match on the final diff](scope-ratio.md) | Ledger match on the final diff | Above 0.9 of the changed lines map to a ledger line. |
| [A green test stays green](green-stays-green.md) | A green test stays green | A test that passed at a checkpoint still passes at the next. |
| [Mistake classes fall](mistake-class-drop.md) | Mistake classes fall | Every class in the taxonomy has a detector that fires in the benchmark. |
| [Token cost per accepted patch falls](token-per-patch.md) | Token cost per accepted patch falls | 55% below the baseline on the 200-step task. |

---

[Back to the master index](../INDEX.md)
