# Filesystem effect

**Doc ID:** LANG-091 | **Type:** language reference | **Owner:** [lang-fs-effect-agent](../../05-agents/lang-fs-effect-agent.md)

> fs covers reading and writing files.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `fs-effect` |
| Owner agent | [lang-fs-effect-agent](../../05-agents/lang-fs-effect-agent.md) |
| Corpus case | C-0091 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
fn read(p: string) -> Result[bytes, IoError] effect [fs]
```

## Meaning

fs covers reading and writing files. Paths are checked against the sandbox root at runtime.

## Rules

A function with fs cannot run under a capability set that omits fs; the linker reports it early.

## Edge cases and pitfalls

- fs paths are confined to the sandbox root; a path that escapes it is a runtime error.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Python: builtins.open; JS: node:fs; Java: java.nio; browser targets: refused at compile time.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Network effect](network-effect.md)
- Next: [Database effect](db-effect.md)
