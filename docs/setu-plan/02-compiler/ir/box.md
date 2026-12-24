# SIR `box` - Box

**Doc ID:** IR-060 | **Type:** SIR instruction | **Owner:** [ir-box-agent](../../05-agents/ir-box-agent.md)

> Boxes a value for dynamic dispatch.

| At a glance | |
|---|---|
| Opcode | `box` |
| Result type | `dyn Trait` |
| Owner agent | [ir-box-agent](../../05-agents/ir-box-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
box: box %d = %v : dyn Trait
```

## Semantics

Boxes a value for dynamic dispatch.

## Example

```sir
entry:
    box %0 = %v : dyn Trait
```

## Lowering per target

Interface boxing or a wrapper object.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `dyn Trait` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Closure call](closure_call.md)
- Next: [Unbox](unbox.md)
