# Context packs

**Doc ID:** LANG-116 | **Type:** language reference | **Owner:** [lang-context-pack-agent](../../05-agents/lang-context-pack-agent.md)

> A context pack is a named, budgeted bundle of inputs passed to a model call.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `context-pack` |
| Owner agent | [lang-context-pack-agent](../../05-agents/lang-context-pack-agent.md) |
| Corpus case | C-0116 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
context Pack { include: [diff, test_report], budget: 6_000 }
```

## Meaning

A context pack is a named, budgeted bundle of inputs passed to a model call.

## Rules

The pack is hashed; two calls with the same hash reuse the cached answer.

## Edge cases and pitfalls

- The pack is hashed, so two calls with the same hash reuse the cached answer; the model id is part of the hash.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

The runtime builds the pack and records its hash in the trace.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Prompt templates](prompt-template.md)
- Next: [Budget guards](budget-guard.md)
