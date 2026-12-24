# Guardrails and policy

**Doc ID:** LANG-123 | **Type:** language reference | **Owner:** [lang-guardrail-agent](../../05-agents/lang-guardrail-agent.md)

> policy states what an agent must not do.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `guardrail` |
| Owner agent | [lang-guardrail-agent](../../05-agents/lang-guardrail-agent.md) |
| Corpus case | C-0123 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
policy { deny_tools: [shell], max_file_bytes: 200_000 }
```

## Meaning

policy states what an agent must not do. The runtime enforces it before the tool runs.

## Rules

A violated policy stops the task and emits a PolicyDenied event; it is not retried.

## Edge cases and pitfalls

- A policy denial is a terminal event with a reason; it is never retried.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Checked by the runtime; also emitted into the tool manifest.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Traces and telemetry](telemetry.md)
