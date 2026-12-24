# SIR `move` - Move

**Doc ID:** IR-003 | **Type:** SIR instruction | **Owner:** [ir-move-agent](../../05-agents/ir-move-agent.md)

> Moves ownership of a value; the source becomes invalid.

| At a glance | |
|---|---|
| Opcode | `move` |
| Result type | `T` |
| Owner agent | [ir-move-agent](../../05-agents/ir-move-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
move: move %d = %s : T
```

## Semantics

Moves ownership of a value; the source becomes invalid.

## Example

```sir
entry:
    move %0 = %s : T
```

## Lowering per target

Assignment in every target.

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
- Previous: [Copy](copy.md)
- Next: [Alloc](alloc.md)
