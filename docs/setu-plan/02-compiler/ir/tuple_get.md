# SIR `tuple_get` - Tuple get

**Doc ID:** IR-008 | **Type:** SIR instruction | **Owner:** [ir-tuple_get-agent](../../05-agents/ir-tuple_get-agent.md)

> Reads a tuple element.

| At a glance | |
|---|---|
| Opcode | `tuple_get` |
| Result type | `T` |
| Owner agent | [ir-tuple_get-agent](../../05-agents/ir-tuple_get-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
tuple_get: tuple_get %d = %s.1 : T
```

## Semantics

Reads a tuple element.

## Example

```sir
entry:
    tuple_get %0 = %s.1 : T
```

## Lowering per target

Index access or destructuring.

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
- Previous: [Field set](field_set.md)
- Next: [Index get](index_get.md)
