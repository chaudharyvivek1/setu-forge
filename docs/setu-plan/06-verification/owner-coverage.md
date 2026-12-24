# Every document has an owner

**Doc ID:** VER-053 | **Type:** verification claim | **Owner:** [verify-owner-coverage-agent](../05-agents/verify-owner-coverage-agent.md)

> No document is missing an owner agent.

| At a glance | |
|---|---|
| Claim | No document is missing an owner agent. |
| Method | The owner check in CI. |
| Owner agent | [verify-owner-coverage-agent](../05-agents/verify-owner-coverage-agent.md) |

## Claim

No document is missing an owner agent.

## Method

The owner check in CI.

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
- Previous: [Replay reproduces a long failure](replay-exact.md)
- Next: [No agent owns two documents](no-duplicate-owner.md)
