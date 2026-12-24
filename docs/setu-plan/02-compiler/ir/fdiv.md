# SIR `fdiv` - Float div

**Doc ID:** IR-027 | **Type:** SIR instruction | **Owner:** [ir-fdiv-agent](../../05-agents/ir-fdiv-agent.md)

> Floating point division, IEEE semantics.

| At a glance | |
|---|---|
| Opcode | `fdiv` |
| Result type | `float` |
| Owner agent | [ir-fdiv-agent](../../05-agents/ir-fdiv-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
fdiv: fdiv %d = %a / %b : float
```

## Semantics

Floating point division, IEEE semantics.

## Example

```sir
entry:
    fdiv %0 = %a / %b : float
```

## Lowering per target

Native /.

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
- Previous: [Float add](fadd.md)
- Next: [Compare](cmp.md)
