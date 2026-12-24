# SIR `index_set` - Index set

**Doc ID:** IR-010 | **Type:** SIR instruction | **Owner:** [ir-index_set-agent](../../05-agents/ir-index_set-agent.md)

> Writes a list element with a bounds check.

| At a glance | |
|---|---|
| Opcode | `index_set` |
| Result type | `unit` |
| Owner agent | [ir-index_set-agent](../../05-agents/ir-index_set-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
index_set: index_set %s[%i] = %v
```

## Semantics

Writes a list element with a bounds check.

## Example

```sir
entry:
    index_set %s[%i] = %v
```

## Lowering per target

Native index assignment.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `unit` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Index get](index_get.md)
- Next: [Len](len.md)
