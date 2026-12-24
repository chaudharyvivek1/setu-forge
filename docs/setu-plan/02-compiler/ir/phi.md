# SIR `phi` - Phi

**Doc ID:** IR-020 | **Type:** SIR instruction | **Owner:** [ir-phi-agent](../../05-agents/ir-phi-agent.md)

> Joins values from predecessor blocks.

| At a glance | |
|---|---|
| Opcode | `phi` |
| Result type | `unit` |
| Owner agent | [ir-phi-agent](../../05-agents/ir-phi-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
phi: phi %d = [bb1: %a, bb2: %b]
```

## Semantics

Joins values from predecessor blocks.

## Example

```sir
entry:
    phi %0 = [bb1: %a, bb2: %b]
```

## Lowering per target

Removed by the backend; becomes a variable.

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
- Previous: [Switch on value](switch_val.md)
- Next: [Add](add.md)
