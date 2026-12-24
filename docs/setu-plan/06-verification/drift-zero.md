# No edit against a stale view

**Doc ID:** VER-056 | **Type:** verification claim | **Owner:** [verify-drift-zero-agent](../05-agents/verify-drift-zero-agent.md)

> Every patch span is re-read before it is applied.

| At a glance | |
|---|---|
| Claim | Every patch span is re-read before it is applied. |
| Method | Patch gate log over the benchmark. |
| Owner agent | [verify-drift-zero-agent](../05-agents/verify-drift-zero-agent.md) |

## Claim

Every patch span is re-read before it is applied.

## Method

Patch gate log over the benchmark.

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
- Previous: [Fleet budgets are enforced](fleet-budget.md)
- Next: [Ledger match on the final diff](scope-ratio.md)
