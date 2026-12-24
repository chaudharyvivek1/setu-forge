# Monomorphisation terminates

**Doc ID:** VER-015 | **Type:** verification claim | **Owner:** [verify-mono-termination-agent](../05-agents/verify-mono-termination-agent.md)

> Generic instantiation always ends or reports a bound.

| At a glance | |
|---|---|
| Claim | Generic instantiation always ends or reports a bound. |
| Method | A depth bound of 64 with a test for the bound. |
| Owner agent | [verify-mono-termination-agent](../05-agents/verify-mono-termination-agent.md) |

## Claim

Generic instantiation always ends or reports a bound.

## Method

A depth bound of 64 with a test for the bound.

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
- Previous: [Inlining preserves scope](inline-scope.md)
- Next: [Defer runs on error paths](drop-on-error.md)
