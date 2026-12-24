# Defer runs on error paths

**Doc ID:** VER-016 | **Type:** verification claim | **Owner:** [verify-drop-on-error-agent](../05-agents/verify-drop-on-error-agent.md)

> A defer executes when the block exits through an error.

| At a glance | |
|---|---|
| Claim | A defer executes when the block exits through an error. |
| Method | Corpus cases for return, throw and panic paths. |
| Owner agent | [verify-drop-on-error-agent](../05-agents/verify-drop-on-error-agent.md) |

## Claim

A defer executes when the block exits through an error.

## Method

Corpus cases for return, throw and panic paths.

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
- Previous: [Monomorphisation terminates](mono-termination.md)
- Next: [Async state machine correctness](async-state.md)
