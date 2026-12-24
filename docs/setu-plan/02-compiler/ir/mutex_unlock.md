# SIR `mutex_unlock` - Mutex unlock

**Doc ID:** IR-074 | **Type:** SIR instruction | **Owner:** [ir-mutex_unlock-agent](../../05-agents/ir-mutex_unlock-agent.md)

> Releases a mutex.

| At a glance | |
|---|---|
| Opcode | `mutex_unlock` |
| Result type | `unit` |
| Owner agent | [ir-mutex_unlock-agent](../../05-agents/ir-mutex_unlock-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
mutex_unlock: mutex_unlock %m
```

## Semantics

Releases a mutex.

## Example

```sir
entry:
    mutex_unlock %m
```

## Lowering per target

unlock.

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
- Previous: [Mutex lock](mutex_lock.md)
- Next: [Atomic read-modify-write](atomic_rmw.md)
