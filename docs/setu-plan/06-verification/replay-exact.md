# Replay reproduces a long failure

**Doc ID:** VER-052 | **Type:** verification claim | **Owner:** [verify-replay-exact-agent](../05-agents/verify-replay-exact-agent.md)

> A replayed long task fails at the same step with the same message.

| At a glance | |
|---|---|
| Claim | A replayed long task fails at the same step with the same message. |
| Method | Replay the recorded run and compare the trace. |
| Owner agent | [verify-replay-exact-agent](../05-agents/verify-replay-exact-agent.md) |

## Claim

A replayed long task fails at the same step with the same message.

## Method

Replay the recorded run and compare the trace.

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
- Previous: [The 200-step benchmark runs](benchmark-200.md)
- Next: [Every document has an owner](owner-coverage.md)
