# SIR `not` - Not

**Doc ID:** IR-030 | **Type:** SIR instruction | **Owner:** [ir-not-agent](../../05-agents/ir-not-agent.md)

> Boolean negation.

| At a glance | |
|---|---|
| Opcode | `not` |
| Result type | `bool` |
| Owner agent | [ir-not-agent](../../05-agents/ir-not-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
not: not %d = !%a : bool
```

## Semantics

Boolean negation.

## Example

```sir
entry:
    not %0 = !%a : bool
```

## Lowering per target

!

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `bool` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Equality](eq.md)
- Next: [And](and.md)
