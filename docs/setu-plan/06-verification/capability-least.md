# Least privilege

**Doc ID:** VER-034 | **Type:** verification claim | **Owner:** [verify-capability-least-agent](../05-agents/verify-capability-least-agent.md)

> A program cannot use an effect its manifest does not grant.

| At a glance | |
|---|---|
| Claim | A program cannot use an effect its manifest does not grant. |
| Method | The linker rejects the program and names the missing capability. |
| Owner agent | [verify-capability-least-agent](../05-agents/verify-capability-least-agent.md) |

## Claim

A program cannot use an effect its manifest does not grant.

## Method

The linker rejects the program and names the missing capability.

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
- Previous: [Escape hatches are counted](unsafe-counted.md)
- Next: [Doc examples compile](doc-example.md)
