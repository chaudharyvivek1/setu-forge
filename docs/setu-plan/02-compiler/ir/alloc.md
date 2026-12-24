# SIR `alloc` - Alloc

**Doc ID:** IR-004 | **Type:** SIR instruction | **Owner:** [ir-alloc-agent](../../05-agents/ir-alloc-agent.md)

> Allocates a value on the heap.

| At a glance | |
|---|---|
| Opcode | `alloc` |
| Result type | `unit` |
| Owner agent | [ir-alloc-agent](../../05-agents/ir-alloc-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
alloc: alloc %d = new T
```

## Semantics

Allocates a value on the heap.

## Example

```sir
entry:
    alloc %0 = new T
```

## Lowering per target

new T / T() / object literal.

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
- Previous: [Move](move.md)
- Next: [Stack alloc](stack_alloc.md)
