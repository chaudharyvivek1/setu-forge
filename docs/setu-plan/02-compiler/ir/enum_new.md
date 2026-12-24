# SIR `enum_new` - Enum new

**Doc ID:** IR-055 | **Type:** SIR instruction | **Owner:** [ir-enum_new-agent](../../05-agents/ir-enum_new-agent.md)

> Constructs an enum value with a payload.

| At a glance | |
|---|---|
| Opcode | `enum_new` |
| Result type | `unit` |
| Owner agent | [ir-enum_new-agent](../../05-agents/ir-enum_new-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
enum_new: enum_new %d = Shape.Circle(%r)
```

## Semantics

Constructs an enum value with a payload.

## Example

```sir
entry:
    enum_new %0 = Shape.Circle(%r)
```

## Lowering per target

Tagged object or enum constructor.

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
- Previous: [Struct new](struct_new.md)
- Next: [Enum tag](enum_tag.md)
