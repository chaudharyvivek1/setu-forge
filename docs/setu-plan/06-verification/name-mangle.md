# Mangled names are unique

**Doc ID:** VER-039 | **Type:** verification claim | **Owner:** [verify-name-mangle-agent](../05-agents/verify-name-mangle-agent.md)

> No two items share a mangled name on any target.

| At a glance | |
|---|---|
| Claim | No two items share a mangled name on any target. |
| Method | A check per backend plus a corpus run. |
| Owner agent | [verify-name-mangle-agent](../05-agents/verify-name-mangle-agent.md) |

## Claim

No two items share a mangled name on any target.

## Method

A check per backend plus a corpus run.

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
- Previous: [CST losslessness](cst-lossless.md)
- Next: [Source maps are complete](source-map.md)
