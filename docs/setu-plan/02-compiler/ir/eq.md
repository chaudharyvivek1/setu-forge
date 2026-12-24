# SIR `eq` - Equality

**Doc ID:** IR-029 | **Type:** SIR instruction | **Owner:** [ir-eq-agent](../../05-agents/ir-eq-agent.md)

> Structural equality via the Eq impl.

| At a glance | |
|---|---|
| Opcode | `eq` |
| Result type | `bool` |
| Owner agent | [ir-eq-agent](../../05-agents/ir-eq-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
eq: eq %d = %a == %b : bool
```

## Semantics

Structural equality via the Eq impl.

## Example

```sir
entry:
    eq %0 = %a == %b : bool
```

## Lowering per target

== or .equals().

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `bool` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Compare](cmp.md)
- Next: [Not](not.md)
