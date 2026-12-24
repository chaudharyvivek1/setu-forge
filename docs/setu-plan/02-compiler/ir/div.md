# SIR `div` - Div

**Doc ID:** IR-024 | **Type:** SIR instruction | **Owner:** [ir-div-agent](../../05-agents/ir-div-agent.md)

> Integer division; division by zero traps.

| At a glance | |
|---|---|
| Opcode | `div` |
| Result type | `int` |
| Owner agent | [ir-div-agent](../../05-agents/ir-div-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
div: div %d = %a / %b : int
```

## Semantics

Integer division; division by zero traps.

## Example

```sir
entry:
    div %0 = %a / %b : int
```

## Lowering per target

Native / with a zero check in dynamic targets.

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
- Previous: [Mul](mul.md)
- Next: [Rem](rem.md)
