# SIR `throw` - Throw

**Doc ID:** IR-064 | **Type:** SIR instruction | **Owner:** [ir-throw-agent](../../05-agents/ir-throw-agent.md)

> Raises a typed error to the enclosing handler.

| At a glance | |
|---|---|
| Opcode | `throw` |
| Result type | `unit` |
| Owner agent | [ir-throw-agent](../../05-agents/ir-throw-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
throw: throw %e
```

## Semantics

Raises a typed error to the enclosing handler.

## Example

```sir
entry:
    throw %e
```

## Lowering per target

throw / raise.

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
- Previous: [Try end](try_end.md)
- Next: [Catch tag](catch_tag.md)
