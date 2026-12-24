# Retry and repair policy

**Doc ID:** LANG-121 | **Type:** language reference | **Owner:** [lang-retry-policy-agent](../../05-agents/lang-retry-policy-agent.md)

> retry wraps a call with a bounded retry and a backoff; the policy is part of the code, not the prompt.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `retry-policy` |
| Owner agent | [lang-retry-policy-agent](../../05-agents/lang-retry-policy-agent.md) |
| Corpus case | C-0121 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
retry(max: 3, backoff: 2s, on: ValidationError)
```

## Meaning

retry wraps a call with a bounded retry and a backoff; the policy is part of the code, not the prompt.

## Rules

A retry that never changes the input is a lint warning (it will fail the same way).

## Edge cases and pitfalls

- A retry that never changes its input is a lint warning: it will fail the same way.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to a loop in the generated runtime adapter.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Schema-typed model calls](llm-call.md)
- Next: [Traces and telemetry](telemetry.md)
