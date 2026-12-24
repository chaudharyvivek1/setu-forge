# Shim completeness

**Doc ID:** VER-032 | **Type:** verification claim | **Owner:** [verify-shim-complete-agent](../05-agents/verify-shim-complete-agent.md)

> Every used feature has a shim on every stable target.

| At a glance | |
|---|---|
| Claim | Every used feature has a shim on every stable target. |
| Method | The shim selector fails the build when a shim is missing. |
| Owner agent | [verify-shim-complete-agent](../05-agents/verify-shim-complete-agent.md) |

## Claim

Every used feature has a shim on every stable target.

## Method

The shim selector fails the build when a shim is missing.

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
- Previous: [Standard library parity](stdlib-parity.md)
- Next: [Escape hatches are counted](unsafe-counted.md)
