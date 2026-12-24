# SIR `mutex_lock` - Mutex lock

**Doc ID:** IR-073 | **Type:** SIR instruction | **Owner:** [ir-mutex_lock-agent](../../05-agents/ir-mutex_lock-agent.md)

> Acquires a mutex.

| At a glance | |
|---|---|
| Opcode | `mutex_lock` |
| Result type | `unit` |
| Owner agent | [ir-mutex_lock-agent](../../05-agents/ir-mutex_lock-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
mutex_lock: mutex_lock %m
```

## Semantics

Acquires a mutex.

## Example

```sir
entry:
    mutex_lock %m
```

## Lowering per target

lock or with-block.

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
- Previous: [Channel recv](channel_recv.md)
- Next: [Mutex unlock](mutex_unlock.md)
