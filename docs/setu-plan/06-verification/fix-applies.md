# Fixes are applicable

**Doc ID:** VER-026 | **Type:** verification claim | **Owner:** [verify-fix-applies-agent](../05-agents/verify-fix-applies-agent.md)

> A suggested fix can be applied unchanged.

| At a glance | |
|---|---|
| Claim | A suggested fix can be applied unchanged. |
| Method | The replay harness applies the fix and reruns the check. |
| Owner agent | [verify-fix-applies-agent](../05-agents/verify-fix-applies-agent.md) |

## Claim

A suggested fix can be applied unchanged.

## Method

The replay harness applies the fix and reruns the check.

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
- Previous: [Diagnostic codes are stable](diagnostic-stable.md)
- Next: [Diagnostic precision](precision-sample.md)
