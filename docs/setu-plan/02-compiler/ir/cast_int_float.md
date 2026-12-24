# SIR `cast_int_float` - Int to float

**Doc ID:** IR-033 | **Type:** SIR instruction | **Owner:** [ir-cast_int_float-agent](../../05-agents/ir-cast_int_float-agent.md)

> Widening numeric conversion.

| At a glance | |
|---|---|
| Opcode | `cast_int_float` |
| Result type | `float` |
| Owner agent | [ir-cast_int_float-agent](../../05-agents/ir-cast_int_float-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
cast_int_float: cast_int_float %d = %a : float
```

## Semantics

Widening numeric conversion.

## Example

```sir
entry:
    cast_int_float %0 = %a : float
```

## Lowering per target

Number() / float().

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `float` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Or](or.md)
- Next: [Float to int](cast_float_int.md)
