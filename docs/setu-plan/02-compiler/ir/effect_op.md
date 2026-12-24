# SIR `effect_op` - Effect operation

**Doc ID:** IR-076 | **Type:** SIR instruction | **Owner:** [ir-effect_op-agent](../../05-agents/ir-effect_op-agent.md)

> Calls an effect operation through the installed handler.

| At a glance | |
|---|---|
| Opcode | `effect_op` |
| Result type | `unit` |
| Owner agent | [ir-effect_op-agent](../../05-agents/ir-effect_op-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
effect_op: effect_op %d = net.get(%url)
```

## Semantics

Calls an effect operation through the installed handler.

## Example

```sir
entry:
    effect_op %0 = net.get(%url)
```

## Lowering per target

A handler method call.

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
- Previous: [Atomic read-modify-write](atomic_rmw.md)
- Next: [Handler install](handler_install.md)
