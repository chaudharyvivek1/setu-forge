# Diagnostic precision

**Doc ID:** VER-027 | **Type:** verification claim | **Owner:** [verify-precision-sample-agent](../05-agents/verify-precision-sample-agent.md)

> At least 95% of emitted errors are true positives.

| At a glance | |
|---|---|
| Claim | At least 95% of emitted errors are true positives. |
| Method | A labelled sample of 500 diagnostics per release. |
| Owner agent | [verify-precision-sample-agent](../05-agents/verify-precision-sample-agent.md) |

## Claim

At least 95% of emitted errors are true positives.

## Method

A labelled sample of 500 diagnostics per release.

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
- Previous: [Fixes are applicable](fix-applies.md)
- Next: [Error escape rate](escape-rate.md)
