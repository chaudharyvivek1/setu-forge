# A failed gate stops the next step

**Doc ID:** VER-044 | **Type:** verification claim | **Owner:** [verify-gate-stops-agent](../05-agents/verify-gate-stops-agent.md)

> No step starts after a failed gate.

| At a glance | |
|---|---|
| Claim | No step starts after a failed gate. |
| Method | Runtime test with a forced gate failure. |
| Owner agent | [verify-gate-stops-agent](../05-agents/verify-gate-stops-agent.md) |

## Claim

No step starts after a failed gate.

## Method

Runtime test with a forced gate failure.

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
- Previous: [Assumption expiry fires](assumption-expiry.md)
- Next: [Rollback leaves a clean tree](rollback-clean.md)
