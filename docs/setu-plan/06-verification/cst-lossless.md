# CST losslessness

**Doc ID:** VER-038 | **Type:** verification claim | **Owner:** [verify-cst-lossless-agent](../05-agents/verify-cst-lossless-agent.md)

> The CST keeps every byte of the source.

| At a glance | |
|---|---|
| Claim | The CST keeps every byte of the source. |
| Method | A property test over the corpus. |
| Owner agent | [verify-cst-lossless-agent](../05-agents/verify-cst-lossless-agent.md) |

## Claim

The CST keeps every byte of the source.

## Method

A property test over the corpus.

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
- Previous: [Grammar round-trip](grammar-rt.md)
- Next: [Mangled names are unique](name-mangle.md)
