# Fleet budgets are enforced

**Doc ID:** VER-055 | **Type:** verification claim | **Owner:** [verify-fleet-budget-agent](../05-agents/verify-fleet-budget-agent.md)

> No unit owner exceeds its group budget.

| At a glance | |
|---|---|
| Claim | No unit owner exceeds its group budget. |
| Method | Trace audit over the benchmark run. |
| Owner agent | [verify-fleet-budget-agent](../05-agents/verify-fleet-budget-agent.md) |

## Claim

No unit owner exceeds its group budget.

## Method

Trace audit over the benchmark run.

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
- Previous: [No agent owns two documents](no-duplicate-owner.md)
- Next: [No edit against a stale view](drift-zero.md)
