# Standard library parity

**Doc ID:** VER-031 | **Type:** verification claim | **Owner:** [verify-stdlib-parity-agent](../05-agents/verify-stdlib-parity-agent.md)

> One stdlib implementation behaves the same on every target.

| At a glance | |
|---|---|
| Claim | One stdlib implementation behaves the same on every target. |
| Method | The corpus includes the stdlib test suite on every backend. |
| Owner agent | [verify-stdlib-parity-agent](../05-agents/verify-stdlib-parity-agent.md) |

## Claim

One stdlib implementation behaves the same on every target.

## Method

The corpus includes the stdlib test suite on every backend.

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
- Previous: [Token saving](token-saving.md)
- Next: [Shim completeness](shim-complete.md)
