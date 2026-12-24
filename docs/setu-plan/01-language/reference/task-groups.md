# Task groups

**Doc ID:** LANG-082 | **Type:** language reference | **Owner:** [lang-task-groups-agent](../../05-agents/lang-task-groups-agent.md)

> A task group waits for all children; if one fails the rest are cancelled and the first error is returned.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `task-groups` |
| Owner agent | [lang-task-groups-agent](../../05-agents/lang-task-groups-agent.md) |
| Corpus case | C-0082 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
group { spawn a(); spawn b() }
```

## Meaning

A task group waits for all children; if one fails the rest are cancelled and the first error is returned.

## Rules

The group owns its children's lifetimes, so no task outlives its scope.

## Edge cases and pitfalls

- A task cannot outlive its group, so a handle used after the group ends is E6012.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Python: asyncio.TaskGroup; Java: StructuredTaskScope; JS: Promise.all with abort.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Shared state](shared-state.md)
- Next: [await](await.md)
