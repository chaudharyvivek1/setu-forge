# Traces and telemetry

**Doc ID:** LANG-122 | **Type:** language reference | **Owner:** [lang-telemetry-agent](../../05-agents/lang-telemetry-agent.md)

> trace marks a span; every model call, tool call and handoff inside it is recorded with its cost.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `telemetry` |
| Owner agent | [lang-telemetry-agent](../../05-agents/lang-telemetry-agent.md) |
| Corpus case | C-0122 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
trace span "review" { ... }
```

## Meaning

trace marks a span; every model call, tool call and handoff inside it is recorded with its cost.

## Rules

The trace id is the join key for replay and for the token report.

## Edge cases and pitfalls

- A span name must be a constant; a computed name is E9016.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Emitted as structured events to the runtime's trace sink.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Retry and repair policy](retry-policy.md)
- Next: [Guardrails and policy](guardrail.md)
