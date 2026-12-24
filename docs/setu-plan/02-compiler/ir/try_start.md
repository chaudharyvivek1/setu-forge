# SIR `try_start` - Try start

**Doc ID:** IR-062 | **Type:** SIR instruction | **Owner:** [ir-try_start-agent](../../05-agents/ir-try_start-agent.md)

> Marks the start of a protected region.

| At a glance | |
|---|---|
| Opcode | `try_start` |
| Result type | `unit` |
| Owner agent | [ir-try_start-agent](../../05-agents/ir-try_start-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
try_start: try_start bb_handler
```

## Semantics

Marks the start of a protected region.

## Example

```sir
entry:
    try_start bb_handler
```

## Lowering per target

try block.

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
- Previous: [Unbox](unbox.md)
- Next: [Try end](try_end.md)
