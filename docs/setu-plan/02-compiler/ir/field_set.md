# SIR `field_set` - Field set

**Doc ID:** IR-007 | **Type:** SIR instruction | **Owner:** [ir-field_set-agent](../../05-agents/ir-field_set-agent.md)

> Writes a struct field.

| At a glance | |
|---|---|
| Opcode | `field_set` |
| Result type | `unit` |
| Owner agent | [ir-field_set-agent](../../05-agents/ir-field_set-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
field_set: field_set %s.0 = %v
```

## Semantics

Writes a struct field.

## Example

```sir
entry:
    field_set %s.0 = %v
```

## Lowering per target

Property assignment.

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
- Previous: [Field get](field_get.md)
- Next: [Tuple get](tuple_get.md)
