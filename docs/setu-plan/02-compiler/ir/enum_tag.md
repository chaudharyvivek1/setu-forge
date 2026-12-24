# SIR `enum_tag` - Enum tag

**Doc ID:** IR-056 | **Type:** SIR instruction | **Owner:** [ir-enum_tag-agent](../../05-agents/ir-enum_tag-agent.md)

> Reads the tag of an enum value.

| At a glance | |
|---|---|
| Opcode | `enum_tag` |
| Result type | `int` |
| Owner agent | [ir-enum_tag-agent](../../05-agents/ir-enum_tag-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
enum_tag: enum_tag %d = %v : int
```

## Semantics

Reads the tag of an enum value.

## Example

```sir
entry:
    enum_tag %0 = %v : int
```

## Lowering per target

A field read on the discriminant.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `int` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Enum new](enum_new.md)
- Next: [Enum payload](enum_payload.md)
