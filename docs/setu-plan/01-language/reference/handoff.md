# Handoff protocol

**Doc ID:** LANG-119 | **Type:** language reference | **Owner:** [lang-handoff-agent](../../05-agents/lang-handoff-agent.md)

> handoff passes a typed payload to another agent and records the handoff edge in the trace.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `handoff` |
| Owner agent | [lang-handoff-agent](../../05-agents/lang-handoff-agent.md) |
| Corpus case | C-0119 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
handoff to Tester { patch, test_plan }
```

## Meaning

handoff passes a typed payload to another agent and records the handoff edge in the trace.

## Rules

The payload type is checked at the call; a handoff to an unknown agent is a compile error.

## Edge cases and pitfalls

- The payload type is checked at the call; a handoff to an unknown agent is E9008.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to a queue message with the payload schema.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Memory store](memory-store.md)
- Next: [Schema-typed model calls](llm-call.md)
