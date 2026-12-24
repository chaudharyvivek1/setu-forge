# SIR `handler_install` - Handler install

**Doc ID:** IR-077 | **Type:** SIR instruction | **Owner:** [ir-handler_install-agent](../../05-agents/ir-handler_install-agent.md)

> Installs an effect handler for a block.

| At a glance | |
|---|---|
| Opcode | `handler_install` |
| Result type | `unit` |
| Owner agent | [ir-handler_install-agent](../../05-agents/ir-handler_install-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
handler_install: handler_install net = %h
```

## Semantics

Installs an effect handler for a block.

## Example

```sir
entry:
    handler_install net = %h
```

## Lowering per target

A parameter or a scoped override.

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
- Previous: [Effect operation](effect_op.md)
- Next: [Drop](drop.md)
