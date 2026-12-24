# Inlining preserves scope

**Doc ID:** VER-014 | **Type:** verification claim | **Owner:** [verify-inline-scope-agent](../05-agents/verify-inline-scope-agent.md)

> An inlined function sees the same bindings it saw before.

| At a glance | |
|---|---|
| Claim | An inlined function sees the same bindings it saw before. |
| Method | Hygienic renaming plus the corpus with the inliner on and off. |
| Owner agent | [verify-inline-scope-agent](../05-agents/verify-inline-scope-agent.md) |

## Claim

An inlined function sees the same bindings it saw before.

## Method

Hygienic renaming plus the corpus with the inliner on and off.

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
- Previous: [CSE merges only pure code](cse-purity.md)
- Next: [Monomorphisation terminates](mono-termination.md)
