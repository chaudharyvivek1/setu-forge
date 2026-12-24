# SIR `iter_next` - Iter next

**Doc ID:** IR-045 | **Type:** SIR instruction | **Owner:** [ir-iter_next-agent](../../05-agents/ir-iter_next-agent.md)

> Advances the iterator and returns the next value or none.

| At a glance | |
|---|---|
| Opcode | `iter_next` |
| Result type | `T?` |
| Owner agent | [ir-iter_next-agent](../../05-agents/ir-iter_next-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
iter_next: iter_next %d = %it : T?
```

## Semantics

Advances the iterator and returns the next value or none.

## Example

```sir
entry:
    iter_next %0 = %it : T?
```

## Lowering per target

next() or the loop condition.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `T?` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [List iter](list_iter.md)
- Next: [Map new](map_new.md)
