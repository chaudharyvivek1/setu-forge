# Duplicate helpers are reported

**Doc ID:** VER-049 | **Type:** verification claim | **Owner:** [verify-duplicate-helper-agent](../05-agents/verify-duplicate-helper-agent.md)

> Two functions with the same normalised body are reported.

| At a glance | |
|---|---|
| Claim | Two functions with the same normalised body are reported. |
| Method | Unit test with a duplicated helper. |
| Owner agent | [verify-duplicate-helper-agent](../05-agents/verify-duplicate-helper-agent.md) |

## Claim

Two functions with the same normalised body are reported.

## Method

Unit test with a duplicated helper.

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
- Previous: [Stale summary is refused](stale-summary-refused.md)
- Next: [Edge-case corpus is applied](edge-corpus.md)
