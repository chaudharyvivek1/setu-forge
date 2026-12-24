# SIR `channel_new` - Channel new

**Doc ID:** IR-070 | **Type:** SIR instruction | **Owner:** [ir-channel_new-agent](../../05-agents/ir-channel_new-agent.md)

> Creates a typed channel.

| At a glance | |
|---|---|
| Opcode | `channel_new` |
| Result type | `unit` |
| Owner agent | [ir-channel_new-agent](../../05-agents/ir-channel_new-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
channel_new: channel_new %c = channel[T](%cap)
```

## Semantics

Creates a typed channel.

## Example

```sir
entry:
    channel_new %c = channel[T](%cap)
```

## Lowering per target

A queue object.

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
- Previous: [Await](await.md)
- Next: [Channel send](channel_send.md)
