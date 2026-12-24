# Output validity claim

**Doc ID:** VER-007 | **Type:** verification claim | **Owner:** [verify-output-parses-agent](../05-agents/verify-output-parses-agent.md)

> Emitted source parses in the target language.

| At a glance | |
|---|---|
| Claim | Emitted source parses in the target language. |
| Method | The target's own parser runs on every emitted file in CI. |
| Owner agent | [verify-output-parses-agent](../05-agents/verify-output-parses-agent.md) |

## Claim

Emitted source parses in the target language.

## Method

The target's own parser runs on every emitted file in CI.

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
- Previous: [SIR invariant claim](sir-invariants.md)
- Next: [Cross-target parity claim](cross-target-parity.md)
