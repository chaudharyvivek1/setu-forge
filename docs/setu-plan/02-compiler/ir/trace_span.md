# SIR `trace_span` - Trace span

**Doc ID:** IR-084 | **Type:** SIR instruction | **Owner:** [ir-trace_span-agent](../../05-agents/ir-trace_span-agent.md)

> Marks a span for tracing and cost accounting.

| At a glance | |
|---|---|
| Opcode | `trace_span` |
| Result type | `unit` |
| Owner agent | [ir-trace_span-agent](../../05-agents/ir-trace_span-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
trace_span: trace_span %name { ... }
```

## Semantics

Marks a span for tracing and cost accounting.

## Example

```sir
entry:
    trace_span %name { ... }
```

## Lowering per target

A runtime span call.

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
- Previous: [Budget check](budget_check.md)
