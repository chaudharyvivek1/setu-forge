# SIR `llm_call` - LLM call

**Doc ID:** IR-080 | **Type:** SIR instruction | **Owner:** [ir-llm_call-agent](../../05-agents/ir-llm_call-agent.md)

> Calls a model and validates the reply against T.

| At a glance | |
|---|---|
| Opcode | `llm_call` |
| Result type | `unit` |
| Owner agent | [ir-llm_call-agent](../../05-agents/ir-llm_call-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
llm_call: llm_call %d = llm[T](prompt: %p, budget: %b)
```

## Semantics

Calls a model and validates the reply against T.

## Example

```sir
entry:
    llm_call %0 = llm[T](prompt: %p, budget: %b)
```

## Lowering per target

A runtime call with a generated schema.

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
- Previous: [Defer push](defer_push.md)
- Next: [Tool call](tool_call.md)
