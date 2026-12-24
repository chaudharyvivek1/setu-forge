# Tool bindings

**Doc ID:** LANG-114 | **Type:** language reference | **Owner:** [lang-tool-binding-agent](../../05-agents/lang-tool-binding-agent.md)

> tool binds a capability to a typed function signature.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `tool-binding` |
| Owner agent | [lang-tool-binding-agent](../../05-agents/lang-tool-binding-agent.md) |
| Corpus case | C-0114 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
tool run_tests: fn(suite: string) -> Result[Report, TestError]
```

## Meaning

tool binds a capability to a typed function signature. The agent may call it only with matching arguments.

## Rules

A tool without an effect declaration cannot touch the network or the filesystem.

## Edge cases and pitfalls

- A tool without an effect declaration cannot touch the network or the filesystem.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Emitted as a JSON-schema tool definition for the runtime.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Task blocks](task-block.md)
- Next: [Prompt templates](prompt-template.md)
