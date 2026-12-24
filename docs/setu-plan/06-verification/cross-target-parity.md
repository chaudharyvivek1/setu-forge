# Cross-target parity claim

**Doc ID:** VER-008 | **Type:** verification claim | **Owner:** [verify-cross-target-parity-agent](../05-agents/verify-cross-target-parity-agent.md)

> Two stable backends produce the same observable result.

| At a glance | |
|---|---|
| Claim | Two stable backends produce the same observable result. |
| Method | Differential fuzzing, 10k programs a week, compared on stdout and exit code. |
| Owner agent | [verify-cross-target-parity-agent](../05-agents/verify-cross-target-parity-agent.md) |

## Claim

Two stable backends produce the same observable result.

## Method

Differential fuzzing, 10k programs a week, compared on stdout and exit code.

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
- Previous: [Output validity claim](output-parses.md)
- Next: [Determinism claim](determinism.md)
