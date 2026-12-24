# SIR `list_get` - List get

**Doc ID:** IR-042 | **Type:** SIR instruction | **Owner:** [ir-list_get-agent](../../05-agents/ir-list_get-agent.md)

> Reads an element with a checked index.

| At a glance | |
|---|---|
| Opcode | `list_get` |
| Result type | `T?` |
| Owner agent | [ir-list_get-agent](../../05-agents/ir-list_get-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
list_get: list_get %d = %l[%i] : T?
```

## Semantics

Reads an element with a checked index.

## Example

```sir
entry:
    list_get %0 = %l[%i] : T?
```

## Lowering per target

index plus a bounds check.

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
- Previous: [List pop](list_pop.md)
- Next: [List len](list_len.md)
