# Network effect

**Doc ID:** LANG-090 | **Type:** language reference | **Owner:** [lang-network-effect-agent](../../05-agents/lang-network-effect-agent.md)

> net covers all socket access.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `network-effect` |
| Owner agent | [lang-network-effect-agent](../../05-agents/lang-network-effect-agent.md) |
| Corpus case | C-0090 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
fn get(url: string) -> Result[bytes, NetError] effect [net]
```

## Meaning

net covers all socket access. A function without net cannot open a connection, by construction.

## Rules

The capability must be granted by the runtime; a denied capability fails at the call, not at startup.

## Edge cases and pitfalls

- A capability that the runtime denies fails at the call, not at startup; declare it in the manifest.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to the target's HTTP client behind a generated adapter.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Async effect](async-effect.md)
- Next: [Filesystem effect](fs-effect.md)
