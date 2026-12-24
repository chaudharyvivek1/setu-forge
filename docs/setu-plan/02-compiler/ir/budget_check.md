# SIR `budget_check` - Budget check

**Doc ID:** IR-083 | **Type:** SIR instruction | **Owner:** [ir-budget_check-agent](../../05-agents/ir-budget_check-agent.md)

> Checks the remaining budget before an expensive step.

| At a glance | |
|---|---|
| Opcode | `budget_check` |
| Result type | `unit` |
| Owner agent | [ir-budget_check-agent](../../05-agents/ir-budget_check-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
budget_check: budget_check %b, cost(%t)
```

## Semantics

Checks the remaining budget before an expensive step.

## Example

```sir
entry:
    budget_check %b, cost(%t)
```

## Lowering per target

A runtime guard call.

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
- Previous: [Handoff](handoff.md)
- Next: [Trace span](trace_span.md)
