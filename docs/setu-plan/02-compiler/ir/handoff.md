# SIR `handoff` - Handoff

**Doc ID:** IR-082 | **Type:** SIR instruction | **Owner:** [ir-handoff-agent](../../05-agents/ir-handoff-agent.md)

> Transfers control and a typed payload to another agent.

| At a glance | |
|---|---|
| Opcode | `handoff` |
| Result type | `unit` |
| Owner agent | [ir-handoff-agent](../../05-agents/ir-handoff-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
handoff: handoff %to, %payload
```

## Semantics

Transfers control and a typed payload to another agent.

## Example

```sir
entry:
    handoff %to, %payload
```

## Lowering per target

A runtime queue message.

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
- Previous: [Tool call](tool_call.md)
- Next: [Budget check](budget_check.md)
