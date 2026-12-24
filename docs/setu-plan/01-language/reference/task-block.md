# Task blocks

**Doc ID:** LANG-113 | **Type:** language reference | **Owner:** [lang-task-block-agent](../../05-agents/lang-task-block-agent.md)

> task is an agent entry point written as a pipeline of steps with a typed input and output.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `task-block` |
| Owner agent | [lang-task-block-agent](../../05-agents/lang-task-block-agent.md) |
| Corpus case | C-0113 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
task fix_bug(issue: Issue) -> Patch {
  plan -> implement -> verify
}
```

## Meaning

task is an agent entry point written as a pipeline of steps with a typed input and output.

## Rules

Each step is a callable that must return the step's declared type; the compiler checks the handoff.

## Edge cases and pitfalls

- Every pipeline step must return the declared type; a mismatch is E9019.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to a state machine the runtime drives.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Agent blocks](agent-block.md)
- Next: [Tool bindings](tool-binding.md)
