# Ledger match on the final diff

**Doc ID:** VER-057 | **Type:** verification claim | **Owner:** [verify-scope-ratio-agent](../05-agents/verify-scope-ratio-agent.md)

> Above 0.9 of the changed lines map to a ledger line.

| At a glance | |
|---|---|
| Claim | Above 0.9 of the changed lines map to a ledger line. |
| Method | Review gate ratio on the benchmark. |
| Owner agent | [verify-scope-ratio-agent](../05-agents/verify-scope-ratio-agent.md) |

## Claim

Above 0.9 of the changed lines map to a ledger line.

## Method

Review gate ratio on the benchmark.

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
- Previous: [No edit against a stale view](drift-zero.md)
- Next: [A green test stays green](green-stays-green.md)
