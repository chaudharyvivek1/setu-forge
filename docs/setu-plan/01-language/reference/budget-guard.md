# Budget guards

**Doc ID:** LANG-117 | **Type:** language reference | **Owner:** [lang-budget-guard-agent](../../05-agents/lang-budget-guard-agent.md)

> budget caps the tokens, calls and wall time an agent or task may consume.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `budget-guard` |
| Owner agent | [lang-budget-guard-agent](../../05-agents/lang-budget-guard-agent.md) |
| Corpus case | C-0117 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
budget { tokens: 20_000, calls: 40, seconds: 120 }
```

## Meaning

budget caps the tokens, calls and wall time an agent or task may consume.

## Rules

Exceeding a cap returns BudgetExceeded; the runtime stops the agent at the next step boundary.

## Edge cases and pitfalls

- The compiler checks the budget is a positive constant; the runtime enforces it at a step boundary.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Enforced by the runtime, visible in the trace.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Context packs](context-pack.md)
- Next: [Memory store](memory-store.md)
