# SIR invariant claim

**Doc ID:** VER-006 | **Type:** verification claim | **Owner:** [verify-sir-invariants-agent](../05-agents/verify-sir-invariants-agent.md)

> Every SIR that reaches a backend passes the verifier.

| At a glance | |
|---|---|
| Claim | Every SIR that reaches a backend passes the verifier. |
| Method | Verifier runs on every compile; the fuzzer asserts it never panics. |
| Owner agent | [verify-sir-invariants-agent](../05-agents/verify-sir-invariants-agent.md) |

## Claim

Every SIR that reaches a backend passes the verifier.

## Method

Verifier runs on every compile; the fuzzer asserts it never panics.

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
- Previous: [Contract claim](contract-check.md)
- Next: [Output validity claim](output-parses.md)
