# SIR `index_get` - Index get

**Doc ID:** IR-009 | **Type:** SIR instruction | **Owner:** [ir-index_get-agent](../../05-agents/ir-index_get-agent.md)

> Reads a list element with a bounds check.

| At a glance | |
|---|---|
| Opcode | `index_get` |
| Result type | `T` |
| Owner agent | [ir-index_get-agent](../../05-agents/ir-index_get-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
index_get: index_get %d = %s[%i] : T
```

## Semantics

Reads a list element with a bounds check.

## Example

```sir
entry:
    index_get %0 = %s[%i] : T
```

## Lowering per target

Native index plus a bounds check where the target lacks one.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `T` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Tuple get](tuple_get.md)
- Next: [Index set](index_set.md)
