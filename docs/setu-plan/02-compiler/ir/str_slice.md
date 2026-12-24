# SIR `str_slice` - String slice

**Doc ID:** IR-038 | **Type:** SIR instruction | **Owner:** [ir-str_slice-agent](../../05-agents/ir-str_slice-agent.md)

> Byte slice with a bounds check.

| At a glance | |
|---|---|
| Opcode | `str_slice` |
| Result type | `string` |
| Owner agent | [ir-str_slice-agent](../../05-agents/ir-str_slice-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
str_slice: str_slice %d = %a[%i..%j] : string
```

## Semantics

Byte slice with a bounds check.

## Example

```sir
entry:
    str_slice %0 = %a[%i..%j] : string
```

## Lowering per target

slice / substring.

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
- Previous: [String length](str_len.md)
- Next: [List new](list_new.md)
