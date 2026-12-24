# SIR `branch` - Branch

**Doc ID:** IR-017 | **Type:** SIR instruction | **Owner:** [ir-branch-agent](../../05-agents/ir-branch-agent.md)

> Conditional branch on a boolean.

| At a glance | |
|---|---|
| Opcode | `branch` |
| Result type | `bb2` |
| Owner agent | [ir-branch-agent](../../05-agents/ir-branch-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
branch: branch %c ? bb1 : bb2
```

## Semantics

Conditional branch on a boolean.

## Example

```sir
entry:
    branch %c ? bb1 : bb2
```

## Lowering per target

if statement.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `bb2` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Jump](jump.md)
- Next: [Switch on tag](switch_tag.md)
