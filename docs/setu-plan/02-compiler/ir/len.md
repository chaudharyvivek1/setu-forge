# SIR `len` - Len

**Doc ID:** IR-011 | **Type:** SIR instruction | **Owner:** [ir-len-agent](../../05-agents/ir-len-agent.md)

> Returns the length of a list, map or string.

| At a glance | |
|---|---|
| Opcode | `len` |
| Result type | `int` |
| Owner agent | [ir-len-agent](../../05-agents/ir-len-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
len: len %d = %s : int
```

## Semantics

Returns the length of a list, map or string.

## Example

```sir
entry:
    len %0 = %s : int
```

## Lowering per target

.length / len() / .len().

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
- Previous: [Index set](index_set.md)
- Next: [Call](call.md)
