# SIR `tool_call` - Tool call

**Doc ID:** IR-081 | **Type:** SIR instruction | **Owner:** [ir-tool_call-agent](../../05-agents/ir-tool_call-agent.md)

> Calls a bound tool.

| At a glance | |
|---|---|
| Opcode | `tool_call` |
| Result type | `unit` |
| Owner agent | [ir-tool_call-agent](../../05-agents/ir-tool_call-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
tool_call: tool_call %d = tool(%name, %args)
```

## Semantics

Calls a bound tool.

## Example

```sir
entry:
    tool_call %0 = tool(%name, %args)
```

## Lowering per target

A runtime call with a JSON schema.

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
- Previous: [LLM call](llm_call.md)
- Next: [Handoff](handoff.md)
