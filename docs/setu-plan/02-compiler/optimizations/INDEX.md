# Optimisations

**Folder:** `02-compiler/optimizations` | **Documents:** 25

| Document | Title | Summary |
|---|---|---|
| [Constant folding](constant-folding.md) | Constant folding | Evaluates constant expressions at compile time. |
| [Copy propagation](copy-propagation.md) | Copy propagation | Replaces a copy with its source value when it is safe. |
| [Dead code elimination](dce.md) | Dead code elimination | Removes blocks and bindings whose result is never used and which are pure. |
| [Common subexpression elimination](cse.md) | Common subexpression elimination | Reuses a computed pure expression within a block. |
| [Function inlining](inlining.md) | Function inlining | Replaces a call with the callee body when the budget allows. |
| [Tail call to loop](tail-call-loop.md) | Tail call to loop | Turns a @tailcall recursion into a loop. |
| [Loop-invariant hoisting](loop-invariant-hoist.md) | Loop-invariant hoisting | Moves a loop-invariant pure expression out of the loop. |
| [Loop unrolling](loop-unroll.md) | Loop unrolling | Duplicates a loop body with a constant trip count up to a limit. |
| [Escape analysis](escape-analysis.md) | Escape analysis | Moves a non-escaping allocation to the stack. |
| [Strength reduction](strength-reduction.md) | Strength reduction | Replaces an expensive operation with an equivalent cheap one. |
| [Bounds check elision](bounds-check-elision.md) | Bounds check elision | Removes a bounds check proven redundant by the range analysis. |
| [Devirtualisation](devirtualisation.md) | Devirtualisation | Turns a dynamic dispatch into a direct call when the concrete type is known. |
| [String builder fusion](string-builder-fusion.md) | String builder fusion | Fuses a chain of concatenations into one builder. |
| [Closure specialisation](closure-specialisation.md) | Closure specialisation | Lifts a closure to a function when it captures nothing. |
| [Match decision tree](match-decision-tree.md) | Match decision tree | Turns a match into an optimal decision tree over tags and values. |
| [Enum tag specialisation](tag-specialisation.md) | Enum tag specialisation | Uses an integer tag when the enum fits in a small int. |
| [Scalar replacement of aggregates](sroa.md) | Scalar replacement of aggregates | Splits a struct into its fields when the struct never escapes. |
| [Memoise pure functions](memoise-pure.md) | Memoise pure functions | Caches a pure function's result per argument tuple when @memo is set. |
| [Comptime unrolling](comptime-unroll.md) | Comptime unrolling | Unrolls a loop whose bounds are comptime constants. |
| [Effect handler inlining](effect-handler-inline.md) | Effect handler inlining | Replaces a handler call with a direct call when the handler is statically known. |
| [Dead import removal](dead-import-removal.md) | Dead import removal | Drops imports whose items are never used. |
| [JSON shape specialisation](json-shape-specialise.md) | JSON shape specialisation | Generates a direct parser for a fixed JSON shape. |
| [Crypto constant folding](crypto-constant-fold.md) | Crypto constant folding | Folds hashes of constant strings at compile time. |
| [Prompt deduplication](agent-prompt-dedup.md) | Prompt deduplication | Merges identical prompt fragments and reuses their cached result hash. |
| [Token budget trimming](token-budget-trim.md) | Token budget trimming | Drops the lowest-ranked context items to fit the token budget. |

---

[Back to the master index](../../INDEX.md)
