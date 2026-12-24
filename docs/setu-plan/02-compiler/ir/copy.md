# SIR `copy` - Copy

**Doc ID:** IR-002 | **Type:** SIR instruction | **Owner:** [ir-copy-agent](../../05-agents/ir-copy-agent.md)

> Copies a value when the target has value semantics.

| At a glance | |
|---|---|
| Opcode | `copy` |
| Result type | `T` |
| Owner agent | [ir-copy-agent](../../05-agents/ir-copy-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
copy: copy %d = %s : T
```

## Semantics

Copies a value when the target has value semantics.

## Example

```sir
entry:
    copy %0 = %s : T
```

## Lowering per target

No-op for reference targets, a copy for value targets.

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
- Previous: [Const](const.md)
- Next: [Move](move.md)
