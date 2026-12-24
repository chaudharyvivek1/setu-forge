# Schema-typed model calls

**Doc ID:** LANG-120 | **Type:** language reference | **Owner:** [lang-llm-call-agent](../../05-agents/lang-llm-call-agent.md)

> llm[T] calls a model and validates the reply against type T before the value is bound.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `llm-call` |
| Owner agent | [lang-llm-call-agent](../../05-agents/lang-llm-call-agent.md) |
| Corpus case | C-0120 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
let plan = llm[Plan](model: "small", prompt: p)
```

## Meaning

llm[T] calls a model and validates the reply against type T before the value is bound.

## Rules

A reply that fails validation is repaired once with the validation error, then returned as Err.

## Edge cases and pitfalls

- A reply that fails validation is repaired once with the validation error, then returned as Err.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to a runtime call with a JSON schema generated from T.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Handoff protocol](handoff.md)
- Next: [Retry and repair policy](retry-policy.md)
