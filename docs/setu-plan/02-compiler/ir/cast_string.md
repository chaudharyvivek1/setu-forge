# SIR `cast_string` - Display to string

**Doc ID:** IR-035 | **Type:** SIR instruction | **Owner:** [ir-cast_string-agent](../../05-agents/ir-cast_string-agent.md)

> Calls the Display impl for the value.

| At a glance | |
|---|---|
| Opcode | `cast_string` |
| Result type | `string` |
| Owner agent | [ir-cast_string-agent](../../05-agents/ir-cast_string-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
cast_string: cast_string %d = %a : string
```

## Semantics

Calls the Display impl for the value.

## Example

```sir
entry:
    cast_string %0 = %a : string
```

## Lowering per target

String(v) / str(v) / String.valueOf.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `string` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Float to int](cast_float_int.md)
- Next: [String concat](str_concat.md)
