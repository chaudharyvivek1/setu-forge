# SIR `list_iter` - List iter

**Doc ID:** IR-044 | **Type:** SIR instruction | **Owner:** [ir-list_iter-agent](../../05-agents/ir-list_iter-agent.md)

> Creates an iterator over a list.

| At a glance | |
|---|---|
| Opcode | `list_iter` |
| Result type | `unit` |
| Owner agent | [ir-list_iter-agent](../../05-agents/ir-list_iter-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
list_iter: list_iter %it = %l
```

## Semantics

Creates an iterator over a list.

## Example

```sir
entry:
    list_iter %it = %l
```

## Lowering per target

for-of / for / iterator.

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
- Previous: [List len](list_len.md)
- Next: [Iter next](iter_next.md)
