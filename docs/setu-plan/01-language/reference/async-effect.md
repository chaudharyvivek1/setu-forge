# Async effect

**Doc ID:** LANG-089 | **Type:** language reference | **Owner:** [lang-async-effect-agent](../../05-agents/lang-async-effect-agent.md)

> async marks a function that may suspend.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `async-effect` |
| Owner agent | [lang-async-effect-agent](../../05-agents/lang-async-effect-agent.md) |
| Corpus case | C-0089 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
fn fetch(url: string) -> bytes effect [net, async]
```

## Meaning

async marks a function that may suspend. It is inferred from await and may be declared explicitly.

## Rules

A function with the async effect cannot be called from a pure context without await.

## Edge cases and pitfalls

- The async effect is inferred from await and may be declared explicitly; a mismatch is E5011.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Targets with native async use it; others get a callback wrapper.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [IO effect](io-effect.md)
- Next: [Network effect](network-effect.md)
