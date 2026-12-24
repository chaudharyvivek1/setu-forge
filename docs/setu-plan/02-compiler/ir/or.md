# SIR `or` - Or

**Doc ID:** IR-032 | **Type:** SIR instruction | **Owner:** [ir-or-agent](../../05-agents/ir-or-agent.md)

> Short-circuit disjunction.

| At a glance | |
|---|---|
| Opcode | `or` |
| Result type | `bool` |
| Owner agent | [ir-or-agent](../../05-agents/ir-or-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
or: or %d = %a || %b : bool
```

## Semantics

Short-circuit disjunction.

## Example

```sir
entry:
    or %0 = %a || %b : bool
```

## Lowering per target

||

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
- Previous: [And](and.md)
- Next: [Int to float](cast_int_float.md)
