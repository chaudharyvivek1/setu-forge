# SIR `rem` - Rem

**Doc ID:** IR-025 | **Type:** SIR instruction | **Owner:** [ir-rem-agent](../../05-agents/ir-rem-agent.md)

> Remainder; the sign follows the dividend.

| At a glance | |
|---|---|
| Opcode | `rem` |
| Result type | `int` |
| Owner agent | [ir-rem-agent](../../05-agents/ir-rem-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
rem: rem %d = %a % %b : int
```

## Semantics

Remainder; the sign follows the dividend.

## Example

```sir
entry:
    rem %0 = %a % %b : int
```

## Lowering per target

Native %.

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
- Previous: [Div](div.md)
- Next: [Float add](fadd.md)
