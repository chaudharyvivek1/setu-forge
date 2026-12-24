# Memory store

**Doc ID:** LANG-118 | **Type:** language reference | **Owner:** [lang-memory-store-agent](../../05-agents/lang-memory-store-agent.md)

> memory declares a typed store an agent may read and write between runs.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `memory-store` |
| Owner agent | [lang-memory-store-agent](../../05-agents/lang-memory-store-agent.md) |
| Corpus case | C-0118 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
memory notes: NoteStore = store("notes")
notes.remember(key, value)
```

## Meaning

memory declares a typed store an agent may read and write between runs.

## Rules

Every write is logged with the agent id and the trace id so a run can be replayed.

## Edge cases and pitfalls

- Every memory write is logged with the trace id so a run can be replayed.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Backed by a file or an index the runtime provides.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Budget guards](budget-guard.md)
- Next: [Handoff protocol](handoff.md)
