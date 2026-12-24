# SIR `atomic_rmw` - Atomic read-modify-write

**Doc ID:** IR-075 | **Type:** SIR instruction | **Owner:** [ir-atomic_rmw-agent](../../05-agents/ir-atomic_rmw-agent.md)

> Atomic add returning the old value.

| At a glance | |
|---|---|
| Opcode | `atomic_rmw` |
| Result type | `int` |
| Owner agent | [ir-atomic_rmw-agent](../../05-agents/ir-atomic_rmw-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
atomic_rmw: atomic_rmw %d = %a.fetch_add(%v) : int
```

## Semantics

Atomic add returning the old value.

## Example

```sir
entry:
    atomic_rmw %0 = %a.fetch_add(%v) : int
```

## Lowering per target

AtomicInteger or sync/atomic.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `int` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Mutex unlock](mutex_unlock.md)
- Next: [Effect operation](effect_op.md)
