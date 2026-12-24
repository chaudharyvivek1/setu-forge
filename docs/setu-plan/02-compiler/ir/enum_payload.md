# SIR `enum_payload` - Enum payload

**Doc ID:** IR-057 | **Type:** SIR instruction | **Owner:** [ir-enum_payload-agent](../../05-agents/ir-enum_payload-agent.md)

> Reads a payload field after a tag check.

| At a glance | |
|---|---|
| Opcode | `enum_payload` |
| Result type | `T` |
| Owner agent | [ir-enum_payload-agent](../../05-agents/ir-enum_payload-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
enum_payload: enum_payload %d = %v.0 : T
```

## Semantics

Reads a payload field after a tag check.

## Example

```sir
entry:
    enum_payload %0 = %v.0 : T
```

## Lowering per target

A cast or a field read.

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
- Previous: [Enum tag](enum_tag.md)
- Next: [Closure new](closure_new.md)
