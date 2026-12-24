# SIR `sub` - Sub

**Doc ID:** IR-022 | **Type:** SIR instruction | **Owner:** [ir-sub-agent](../../05-agents/ir-sub-agent.md)

> Integer subtraction.

| At a glance | |
|---|---|
| Opcode | `sub` |
| Result type | `int` |
| Owner agent | [ir-sub-agent](../../05-agents/ir-sub-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
sub: sub %d = %a - %b : int
```

## Semantics

Integer subtraction.

## Example

```sir
entry:
    sub %0 = %a - %b : int
```

## Lowering per target

Native -.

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
- Previous: [Add](add.md)
- Next: [Mul](mul.md)
