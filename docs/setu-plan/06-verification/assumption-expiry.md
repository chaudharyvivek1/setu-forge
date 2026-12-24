# Assumption expiry fires

**Doc ID:** VER-043 | **Type:** verification claim | **Owner:** [verify-assumption-expiry-agent](../05-agents/verify-assumption-expiry-agent.md)

> An assumption is marked stale when a file in its expiry set changes.

| At a glance | |
|---|---|
| Claim | An assumption is marked stale when a file in its expiry set changes. |
| Method | Change a file and read the log. |
| Owner agent | [verify-assumption-expiry-agent](../05-agents/verify-assumption-expiry-agent.md) |

## Claim

An assumption is marked stale when a file in its expiry set changes.

## Method

Change a file and read the log.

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
- Previous: [Checkpoint resume](checkpoint-resume.md)
- Next: [A failed gate stops the next step](gate-stops.md)
