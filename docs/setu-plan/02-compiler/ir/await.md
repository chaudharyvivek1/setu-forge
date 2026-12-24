# SIR `await` - Await

**Doc ID:** IR-069 | **Type:** SIR instruction | **Owner:** [ir-await-agent](../../05-agents/ir-await-agent.md)

> Waits for a task or a future.

| At a glance | |
|---|---|
| Opcode | `await` |
| Result type | `T` |
| Owner agent | [ir-await-agent](../../05-agents/ir-await-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
await: await %t : T
```

## Semantics

Waits for a task or a future.

## Example

```sir
entry:
    await %t : T
```

## Lowering per target

await or get().

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `T` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Spawn](spawn.md)
- Next: [Channel new](channel_new.md)
