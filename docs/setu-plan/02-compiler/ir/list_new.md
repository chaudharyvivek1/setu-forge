# SIR `list_new` - List new

**Doc ID:** IR-039 | **Type:** SIR instruction | **Owner:** [ir-list_new-agent](../../05-agents/ir-list_new-agent.md)

> Creates an empty list.

| At a glance | |
|---|---|
| Opcode | `list_new` |
| Result type | `unit` |
| Owner agent | [ir-list_new-agent](../../05-agents/ir-list_new-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
list_new: list_new %d = list[T]()
```

## Semantics

Creates an empty list.

## Example

```sir
entry:
    list_new %0 = list[T]()
```

## Lowering per target

[] or new ArrayList<>().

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
- Previous: [String slice](str_slice.md)
- Next: [List push](list_push.md)
