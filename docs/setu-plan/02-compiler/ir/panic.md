# SIR `panic` - Panic

**Doc ID:** IR-066 | **Type:** SIR instruction | **Owner:** [ir-panic-agent](../../05-agents/ir-panic-agent.md)

> Aborts the process with a message.

| At a glance | |
|---|---|
| Opcode | `panic` |
| Result type | `unit` |
| Owner agent | [ir-panic-agent](../../05-agents/ir-panic-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
panic: panic %msg
```

## Semantics

Aborts the process with a message.

## Example

```sir
entry:
    panic %msg
```

## Lowering per target

panic / throw new Error / raise.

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
- Previous: [Catch tag](catch_tag.md)
- Next: [Assert](assert.md)
