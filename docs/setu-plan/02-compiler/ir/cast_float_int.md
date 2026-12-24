# SIR `cast_float_int` - Float to int

**Doc ID:** IR-034 | **Type:** SIR instruction | **Owner:** [ir-cast_float_int-agent](../../05-agents/ir-cast_float_int-agent.md)

> Truncating conversion toward zero.

| At a glance | |
|---|---|
| Opcode | `cast_float_int` |
| Result type | `int` |
| Owner agent | [ir-cast_float_int-agent](../../05-agents/ir-cast_float_int-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
cast_float_int: cast_float_int %d = %a : int
```

## Semantics

Truncating conversion toward zero.

## Example

```sir
entry:
    cast_float_int %0 = %a : int
```

## Lowering per target

Math.trunc / int().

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
- Previous: [Int to float](cast_int_float.md)
- Next: [Display to string](cast_string.md)
