# SIR `set_add` - Set add

**Doc ID:** IR-052 | **Type:** SIR instruction | **Owner:** [ir-set_add-agent](../../05-agents/ir-set_add-agent.md)

> Adds a value to a set.

| At a glance | |
|---|---|
| Opcode | `set_add` |
| Result type | `unit` |
| Owner agent | [ir-set_add-agent](../../05-agents/ir-set_add-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
set_add: set_add %s, %v
```

## Semantics

Adds a value to a set.

## Example

```sir
entry:
    set_add %s, %v
```

## Lowering per target

add.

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
- Previous: [Set new](set_new.md)
- Next: [Set has](set_has.md)
