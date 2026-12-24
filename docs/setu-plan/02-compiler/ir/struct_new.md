# SIR `struct_new` - Struct new

**Doc ID:** IR-054 | **Type:** SIR instruction | **Owner:** [ir-struct_new-agent](../../05-agents/ir-struct_new-agent.md)

> Constructs a struct value.

| At a glance | |
|---|---|
| Opcode | `struct_new` |
| Result type | `unit` |
| Owner agent | [ir-struct_new-agent](../../05-agents/ir-struct_new-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
struct_new: struct_new %d = Point { x: %a, y: %b }
```

## Semantics

Constructs a struct value.

## Example

```sir
entry:
    struct_new %0 = Point { x: %a, y: %b }
```

## Lowering per target

Object or record literal.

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
- Previous: [Set has](set_has.md)
- Next: [Enum new](enum_new.md)
