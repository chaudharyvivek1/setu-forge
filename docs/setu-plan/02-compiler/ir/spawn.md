# SIR `spawn` - Spawn

**Doc ID:** IR-068 | **Type:** SIR instruction | **Owner:** [ir-spawn-agent](../../05-agents/ir-spawn-agent.md)

> Starts a task and returns its handle.

| At a glance | |
|---|---|
| Opcode | `spawn` |
| Result type | `Task[T]` |
| Owner agent | [ir-spawn-agent](../../05-agents/ir-spawn-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
spawn: spawn %f(%a) : Task[T]
```

## Semantics

Starts a task and returns its handle.

## Example

```sir
entry:
    spawn %f(%a) : Task[T]
```

## Lowering per target

A task or goroutine start.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `Task[T]` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Assert](assert.md)
- Next: [Await](await.md)
