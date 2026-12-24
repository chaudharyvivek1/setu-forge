# Agent blocks

**Doc ID:** LANG-112 | **Type:** language reference | **Owner:** [lang-agent-block-agent](../../05-agents/lang-agent-block-agent.md)

> agent declares a bounded unit of work with declared tools, a budget and typed entry points.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `agent-block` |
| Owner agent | [lang-agent-block-agent](../../05-agents/lang-agent-block-agent.md) |
| Corpus case | C-0112 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
agent Reviewer {
  tools: [read_file, run_tests]
  budget: { tokens: 20_000, seconds: 120 }
  fn review(diff: Diff) -> Review { ... }
}
```

## Meaning

agent declares a bounded unit of work with declared tools, a budget and typed entry points.

## Rules

An agent block compiles to an ordinary module plus a manifest the runtime uses to schedule it.

## Edge cases and pitfalls

- An agent block may contain only tools, budget, fn and task; a struct inside it is E2040.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to a class with a manifest; the runtime enforces the budget.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Lint directives](lint-directives.md)
- Next: [Task blocks](task-block.md)
