# SIR `str_concat` - String concat

**Doc ID:** IR-036 | **Type:** SIR instruction | **Owner:** [ir-str_concat-agent](../../05-agents/ir-str_concat-agent.md)

> Concatenates two strings.

| At a glance | |
|---|---|
| Opcode | `str_concat` |
| Result type | `string` |
| Owner agent | [ir-str_concat-agent](../../05-agents/ir-str_concat-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
str_concat: str_concat %d = %a + %b : string
```

## Semantics

Concatenates two strings.

## Example

```sir
entry:
    str_concat %0 = %a + %b : string
```

## Lowering per target

Concat or a builder join.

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
- Previous: [Display to string](cast_string.md)
- Next: [String length](str_len.md)
