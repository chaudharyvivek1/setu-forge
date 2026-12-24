# SIR `str_len` - String length

**Doc ID:** IR-037 | **Type:** SIR instruction | **Owner:** [ir-str_len-agent](../../05-agents/ir-str_len-agent.md)

> Length in bytes of a UTF-8 string.

| At a glance | |
|---|---|
| Opcode | `str_len` |
| Result type | `int` |
| Owner agent | [ir-str_len-agent](../../05-agents/ir-str_len-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
str_len: str_len %d = %a : int
```

## Semantics

Length in bytes of a UTF-8 string.

## Example

```sir
entry:
    str_len %0 = %a : int
```

## Lowering per target

length / len().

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
- Previous: [String concat](str_concat.md)
- Next: [String slice](str_slice.md)
