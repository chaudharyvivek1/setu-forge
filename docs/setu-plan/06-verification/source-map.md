# Source maps are complete

**Doc ID:** VER-040 | **Type:** verification claim | **Owner:** [verify-source-map-agent](../05-agents/verify-source-map-agent.md)

> Every generated range maps to a Setu range.

| At a glance | |
|---|---|
| Claim | Every generated range maps to a Setu range. |
| Method | The source map checker runs on every backend output. |
| Owner agent | [verify-source-map-agent](../05-agents/verify-source-map-agent.md) |

## Claim

Every generated range maps to a Setu range.

## Method

The source map checker runs on every backend output.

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
- Previous: [Mangled names are unique](name-mangle.md)
- Next: [Ledger completeness](ledger-complete.md)
