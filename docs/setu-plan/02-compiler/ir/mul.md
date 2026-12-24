# SIR `mul` - Mul

**Doc ID:** IR-023 | **Type:** SIR instruction | **Owner:** [ir-mul-agent](../../05-agents/ir-mul-agent.md)

> Integer multiplication.

| At a glance | |
|---|---|
| Opcode | `mul` |
| Result type | `int` |
| Owner agent | [ir-mul-agent](../../05-agents/ir-mul-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
mul: mul %d = %a * %b : int
```

## Semantics

Integer multiplication.

## Example

```sir
entry:
    mul %0 = %a * %b : int
```

## Lowering per target

Native *.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `int` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Sub](sub.md)
- Next: [Div](div.md)
