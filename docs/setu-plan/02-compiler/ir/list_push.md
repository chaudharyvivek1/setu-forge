# SIR `list_push` - List push

**Doc ID:** IR-040 | **Type:** SIR instruction | **Owner:** [ir-list_push-agent](../../05-agents/ir-list_push-agent.md)

> Appends an element.

| At a glance | |
|---|---|
| Opcode | `list_push` |
| Result type | `unit` |
| Owner agent | [ir-list_push-agent](../../05-agents/ir-list_push-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
list_push: list_push %l, %v
```

## Semantics

Appends an element.

## Example

```sir
entry:
    list_push %l, %v
```

## Lowering per target

push / append / add.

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
- Previous: [List new](list_new.md)
- Next: [List pop](list_pop.md)
