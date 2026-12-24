# SIR `unbox` - Unbox

**Doc ID:** IR-061 | **Type:** SIR instruction | **Owner:** [ir-unbox-agent](../../05-agents/ir-unbox-agent.md)

> Unboxes a dynamic value after a checked cast.

| At a glance | |
|---|---|
| Opcode | `unbox` |
| Result type | `T` |
| Owner agent | [ir-unbox-agent](../../05-agents/ir-unbox-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
unbox: unbox %d = %v : T
```

## Semantics

Unboxes a dynamic value after a checked cast.

## Example

```sir
entry:
    unbox %0 = %v : T
```

## Lowering per target

A checked cast.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `T` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Box](box.md)
- Next: [Try start](try_start.md)
