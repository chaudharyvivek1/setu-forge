# SIR `channel_recv` - Channel recv

**Doc ID:** IR-072 | **Type:** SIR instruction | **Owner:** [ir-channel_recv-agent](../../05-agents/ir-channel_recv-agent.md)

> Receives a value, or none when closed.

| At a glance | |
|---|---|
| Opcode | `channel_recv` |
| Result type | `T?` |
| Owner agent | [ir-channel_recv-agent](../../05-agents/ir-channel_recv-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
channel_recv: channel_recv %d = %c : T?
```

## Semantics

Receives a value, or none when closed.

## Example

```sir
entry:
    channel_recv %0 = %c : T?
```

## Lowering per target

take or recv.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `T?` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Channel send](channel_send.md)
- Next: [Mutex lock](mutex_lock.md)
