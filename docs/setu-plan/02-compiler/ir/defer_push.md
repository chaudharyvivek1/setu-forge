# SIR `defer_push` - Defer push

**Doc ID:** IR-079 | **Type:** SIR instruction | **Owner:** [ir-defer_push-agent](../../05-agents/ir-defer_push-agent.md)

> Schedules a call at block exit.

| At a glance | |
|---|---|
| Opcode | `defer_push` |
| Result type | `unit` |
| Owner agent | [ir-defer_push-agent](../../05-agents/ir-defer_push-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
defer_push: defer_push %f(%a)
```

## Semantics

Schedules a call at block exit.

## Example

```sir
entry:
    defer_push %f(%a)
```

## Lowering per target

A finally clause or a defer statement.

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
- Previous: [Drop](drop.md)
- Next: [LLM call](llm_call.md)
