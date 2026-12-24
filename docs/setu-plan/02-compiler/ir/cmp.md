# SIR `cmp` - Compare

**Doc ID:** IR-028 | **Type:** SIR instruction | **Owner:** [ir-cmp-agent](../../05-agents/ir-cmp-agent.md)

> Comparison returning bool.

| At a glance | |
|---|---|
| Opcode | `cmp` |
| Result type | `bool` |
| Owner agent | [ir-cmp-agent](../../05-agents/ir-cmp-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
cmp: cmp %d = %a < %b : bool
```

## Semantics

Comparison returning bool.

## Example

```sir
entry:
    cmp %0 = %a < %b : bool
```

## Lowering per target

Native comparison.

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
- Previous: [Float div](fdiv.md)
- Next: [Equality](eq.md)
