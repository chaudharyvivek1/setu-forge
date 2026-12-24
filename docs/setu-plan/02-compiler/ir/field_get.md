# SIR `field_get` - Field get

**Doc ID:** IR-006 | **Type:** SIR instruction | **Owner:** [ir-field_get-agent](../../05-agents/ir-field_get-agent.md)

> Reads a struct field by index.

| At a glance | |
|---|---|
| Opcode | `field_get` |
| Result type | `T` |
| Owner agent | [ir-field_get-agent](../../05-agents/ir-field_get-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
field_get: field_get %d = %s.0 : T
```

## Semantics

Reads a struct field by index.

## Example

```sir
entry:
    field_get %0 = %s.0 : T
```

## Lowering per target

Property access.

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
- Previous: [Stack alloc](stack_alloc.md)
- Next: [Field set](field_set.md)
