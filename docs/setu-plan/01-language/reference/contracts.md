# Contracts

**Doc ID:** LANG-071 | **Type:** language reference | **Owner:** [lang-contracts-agent](../../05-agents/lang-contracts-agent.md)

> requires and ensures state pre- and post-conditions the verifier may prove or check at runtime.

| At a glance | |
|---|---|
| Group | errors |
| Reference id | `contracts` |
| Owner agent | [lang-contracts-agent](../../05-agents/lang-contracts-agent.md) |
| Corpus case | C-0071 |
| Grammar | [error-handling.md](../grammar/error-handling.md) |

## Syntax

```setu
fn sqrt(x: float) -> float
  requires x >= 0.0
  ensures result * result ~= x
```

## Meaning

requires and ensures state pre- and post-conditions the verifier may prove or check at runtime.

## Rules

Contracts are part of the public signature and appear in the generated documentation.

## Edge cases and pitfalls

- A contract is part of the public signature: changing a requires clause is a breaking change.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Runtime-checked by default; statically discharged where the verifier succeeds.

## Diagnostics

Related codes: [E4022](../../02-compiler/diagnostics/E4022.md), [E4023](../../02-compiler/diagnostics/E4023.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Assertions](assertions.md)
- Next: [Checked exceptions at the boundary](checked-boundary.md)
