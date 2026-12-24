# DCE keeps effects

**Doc ID:** VER-012 | **Type:** verification claim | **Owner:** [verify-dce-purity-agent](../05-agents/verify-dce-purity-agent.md)

> Dead code elimination never removes an impure instruction.

| At a glance | |
|---|---|
| Claim | Dead code elimination never removes an impure instruction. |
| Method | Unit cases with an impure call in dead position. |
| Owner agent | [verify-dce-purity-agent](../05-agents/verify-dce-purity-agent.md) |

## Claim

Dead code elimination never removes an impure instruction.

## Method

Unit cases with an impure call in dead position.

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
- Previous: [Folding preserves value](fold-value.md)
- Next: [CSE merges only pure code](cse-purity.md)
