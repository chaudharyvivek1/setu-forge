# Capability declaration

**Doc ID:** LANG-103 | **Type:** language reference | **Owner:** [lang-capabilities-agent](../../05-agents/lang-capabilities-agent.md)

> The manifest lists the effects the program may use.

| At a glance | |
|---|---|
| Group | modules |
| Reference id | `capabilities` |
| Owner agent | [lang-capabilities-agent](../../05-agents/lang-capabilities-agent.md) |
| Corpus case | C-0103 |
| Grammar | [packages.md](../grammar/packages.md) |

## Syntax

```setu
capabilities = ["net", "fs:read:/data"]
```

## Meaning

The manifest lists the effects the program may use. The linker rejects a program whose code needs more.

## Rules

Capabilities are least-privilege: fs:read:/data does not allow writes.

## Edge cases and pitfalls

- fs:read:/data does not allow writes; the linker rejects a program that needs more.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Enforced at startup by the runtime and at build time by the linker.

## Diagnostics

Related codes: [E3005](../../02-compiler/diagnostics/E3005.md), [E3006](../../02-compiler/diagnostics/E3006.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [The prelude](prelude.md)
- Next: [Compile-time evaluation](comptime.md)
