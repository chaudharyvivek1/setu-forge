# SIR `list_pop` - List pop

**Doc ID:** IR-041 | **Type:** SIR instruction | **Owner:** [ir-list_pop-agent](../../05-agents/ir-list_pop-agent.md)

> Removes and returns the last element, or none.

| At a glance | |
|---|---|
| Opcode | `list_pop` |
| Result type | `T?` |
| Owner agent | [ir-list_pop-agent](../../05-agents/ir-list_pop-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
list_pop: list_pop %d = %l : T?
```

## Semantics

Removes and returns the last element, or none.

## Example

```sir
entry:
    list_pop %0 = %l : T?
```

## Lowering per target

pop.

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
- Previous: [List push](list_push.md)
- Next: [List get](list_get.md)
