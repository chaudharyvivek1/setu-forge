# Prompt templates

**Doc ID:** LANG-115 | **Type:** language reference | **Owner:** [lang-prompt-template-agent](../../05-agents/lang-prompt-template-agent.md)

> prompt is a typed template with named inputs.

| At a glance | |
|---|---|
| Group | agents |
| Reference id | `prompt-template` |
| Owner agent | [lang-prompt-template-agent](../../05-agents/lang-prompt-template-agent.md) |
| Corpus case | C-0115 |
| Grammar | [agents.md](../grammar/agents.md) |

## Syntax

```setu
prompt Explain { system: "You explain code.", input: code: string }
```

## Meaning

prompt is a typed template with named inputs. Inputs are interpolated and escaped, never concatenated by hand.

## Rules

Prompt text is a compile-time constant; a prompt that reads a file is an error.

## Edge cases and pitfalls

- Prompt text is a compile-time constant; a prompt that reads a file is an error.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Rendered to a string by the runtime from the typed arguments.

## Diagnostics

Related codes: [E9001](../../02-compiler/diagnostics/E9001.md), [E9004](../../02-compiler/diagnostics/E9004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Tool bindings](tool-binding.md)
- Next: [Context packs](context-pack.md)
