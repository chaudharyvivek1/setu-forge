# Docs links resolve

**Doc ID:** VER-036 | **Type:** verification claim | **Owner:** [verify-link-valid-agent](../05-agents/verify-link-valid-agent.md)

> Every relative link in the docs set points to a real file.

| At a glance | |
|---|---|
| Claim | Every relative link in the docs set points to a real file. |
| Method | The link checker runs on every build. |
| Owner agent | [verify-link-valid-agent](../05-agents/verify-link-valid-agent.md) |

## Claim

Every relative link in the docs set points to a real file.

## Method

The link checker runs on every build.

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
- Previous: [Doc examples compile](doc-example.md)
- Next: [Grammar round-trip](grammar-rt.md)
