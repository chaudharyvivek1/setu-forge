# Async state machine correctness

**Doc ID:** VER-017 | **Type:** verification claim | **Owner:** [verify-async-state-agent](../05-agents/verify-async-state-agent.md)

> An await resumes exactly where it suspended.

| At a glance | |
|---|---|
| Claim | An await resumes exactly where it suspended. |
| Method | The async corpus runs on js, py and java and compares the trace. |
| Owner agent | [verify-async-state-agent](../05-agents/verify-async-state-agent.md) |

## Claim

An await resumes exactly where it suspended.

## Method

The async corpus runs on js, py and java and compares the trace.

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
- Previous: [Defer runs on error paths](drop-on-error.md)
- Next: [Lock order is acyclic](lock-order.md)
