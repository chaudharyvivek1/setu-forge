# SIR `channel_send` - Channel send

**Doc ID:** IR-071 | **Type:** SIR instruction | **Owner:** [ir-channel_send-agent](../../05-agents/ir-channel_send-agent.md)

> Sends a value on a channel.

| At a glance | |
|---|---|
| Opcode | `channel_send` |
| Result type | `unit` |
| Owner agent | [ir-channel_send-agent](../../05-agents/ir-channel_send-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
channel_send: channel_send %c, %v
```

## Semantics

Sends a value on a channel.

## Example

```sir
entry:
    channel_send %c, %v
```

## Lowering per target

put or send.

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
- Previous: [Channel new](channel_new.md)
- Next: [Channel recv](channel_recv.md)
