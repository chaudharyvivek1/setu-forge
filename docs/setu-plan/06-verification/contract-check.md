# Contract claim

**Doc ID:** VER-005 | **Type:** verification claim | **Owner:** [verify-contract-check-agent](../05-agents/verify-contract-check-agent.md)

> A requires clause holds at every call in debug builds.

| At a glance | |
|---|---|
| Claim | A requires clause holds at every call in debug builds. |
| Method | Runtime check on entry plus static discharge where the verifier succeeds. |
| Owner agent | [verify-contract-check-agent](../05-agents/verify-contract-check-agent.md) |

## Claim

A requires clause holds at every call in debug builds.

## Method

Runtime check on entry plus static discharge where the verifier succeeds.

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
- Previous: [Borrow safety claim](borrow-safety.md)
- Next: [SIR invariant claim](sir-invariants.md)
