# SIR `stack_alloc` - Stack alloc

**Doc ID:** IR-005 | **Type:** SIR instruction | **Owner:** [ir-stack_alloc-agent](../../05-agents/ir-stack_alloc-agent.md)

> Allocates a value on the stack after escape analysis.

| At a glance | |
|---|---|
| Opcode | `stack_alloc` |
| Result type | `unit` |
| Owner agent | [ir-stack_alloc-agent](../../05-agents/ir-stack_alloc-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
stack_alloc: stack_alloc %d = T
```

## Semantics

Allocates a value on the stack after escape analysis.

## Example

```sir
entry:
    stack_alloc %0 = T
```

## Lowering per target

A local variable.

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
- Previous: [Alloc](alloc.md)
- Next: [Field get](field_get.md)
