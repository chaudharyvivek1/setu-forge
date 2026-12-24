# SIR `fadd` - Float add

**Doc ID:** IR-026 | **Type:** SIR instruction | **Owner:** [ir-fadd-agent](../../05-agents/ir-fadd-agent.md)

> Floating point addition.

| At a glance | |
|---|---|
| Opcode | `fadd` |
| Result type | `float` |
| Owner agent | [ir-fadd-agent](../../05-agents/ir-fadd-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
fadd: fadd %d = %a + %b : float
```

## Semantics

Floating point addition.

## Example

```sir
entry:
    fadd %0 = %a + %b : float
```

## Lowering per target

Native +.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `float` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Rem](rem.md)
- Next: [Float div](fdiv.md)
