# CSE merges only pure code

**Doc ID:** VER-013 | **Type:** verification claim | **Owner:** [verify-cse-purity-agent](../05-agents/verify-cse-purity-agent.md)

> Common subexpression elimination never merges an impure expression.

| At a glance | |
|---|---|
| Claim | Common subexpression elimination never merges an impure expression. |
| Method | Unit cases with a call, an effect op and a panic in the candidate. |
| Owner agent | [verify-cse-purity-agent](../05-agents/verify-cse-purity-agent.md) |

## Claim

Common subexpression elimination never merges an impure expression.

## Method

Unit cases with a call, an effect op and a panic in the candidate.

## Evidence required

- A test or a measurement that would fail if the claim were false.
- The evidence is linked from this page and reruns in CI.

## If the claim is false

- A counterexample is filed as a corpus case before the fix.
- The claim page is marked open until the case passes.

## Status

Open until the evidence is attached to this page.

---

## Related

- [Folder index](INDEX.md)
- Previous: [DCE keeps effects](dce-purity.md)
- Next: [Inlining preserves scope](inline-scope.md)
