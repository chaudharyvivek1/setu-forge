# SIR `set_new` - Set new

**Doc ID:** IR-051 | **Type:** SIR instruction | **Owner:** [ir-set_new-agent](../../05-agents/ir-set_new-agent.md)

> Creates an empty set.

| At a glance | |
|---|---|
| Opcode | `set_new` |
| Result type | `unit` |
| Owner agent | [ir-set_new-agent](../../05-agents/ir-set_new-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
set_new: set_new %d = set[T]()
```

## Semantics

Creates an empty set.

## Example

```sir
entry:
    set_new %0 = set[T]()
```

## Lowering per target

new Set().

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
- Previous: [Map delete](map_del.md)
- Next: [Set add](set_add.md)
