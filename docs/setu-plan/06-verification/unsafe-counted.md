# Escape hatches are counted

**Doc ID:** VER-033 | **Type:** verification claim | **Owner:** [verify-unsafe-counted-agent](../05-agents/verify-unsafe-counted-agent.md)

> Every unsafe, extern and @backend appears in the module report.

| At a glance | |
|---|---|
| Claim | Every unsafe, extern and @backend appears in the module report. |
| Method | The lint runs on every build; the count is a report field. |
| Owner agent | [verify-unsafe-counted-agent](../05-agents/verify-unsafe-counted-agent.md) |

## Claim

Every unsafe, extern and @backend appears in the module report.

## Method

The lint runs on every build; the count is a report field.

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
- Previous: [Shim completeness](shim-complete.md)
- Next: [Least privilege](capability-least.md)
