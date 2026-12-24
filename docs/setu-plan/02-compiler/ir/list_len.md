# SIR `list_len` - List len

**Doc ID:** IR-043 | **Type:** SIR instruction | **Owner:** [ir-list_len-agent](../../05-agents/ir-list_len-agent.md)

> Length of a list.

| At a glance | |
|---|---|
| Opcode | `list_len` |
| Result type | `int` |
| Owner agent | [ir-list_len-agent](../../05-agents/ir-list_len-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
list_len: list_len %d = %l : int
```

## Semantics

Length of a list.

## Example

```sir
entry:
    list_len %0 = %l : int
```

## Lowering per target

.length / len().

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
- Previous: [List get](list_get.md)
- Next: [List iter](list_iter.md)
