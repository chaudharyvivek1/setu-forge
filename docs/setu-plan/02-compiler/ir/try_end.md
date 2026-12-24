# SIR `try_end` - Try end

**Doc ID:** IR-063 | **Type:** SIR instruction | **Owner:** [ir-try_end-agent](../../05-agents/ir-try_end-agent.md)

> Marks the end of a protected region.

| At a glance | |
|---|---|
| Opcode | `try_end` |
| Result type | `unit` |
| Owner agent | [ir-try_end-agent](../../05-agents/ir-try_end-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
try_end: try_end
```

## Semantics

Marks the end of a protected region.

## Example

```sir
entry:
    try_end
```

## Lowering per target

End of try.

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
- Previous: [Try start](try_start.md)
- Next: [Throw](throw.md)
