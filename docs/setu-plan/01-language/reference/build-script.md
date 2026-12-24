# Build scripts

**Doc ID:** LANG-100 | **Type:** language reference | **Owner:** [lang-build-script-agent](../../05-agents/lang-build-script-agent.md)

> A build script may generate source files and set build flags, but may not modify the compiler.

| At a glance | |
|---|---|
| Group | modules |
| Reference id | `build-script` |
| Owner agent | [lang-build-script-agent](../../05-agents/lang-build-script-agent.md) |
| Corpus case | C-0100 |
| Grammar | [packages.md](../grammar/packages.md) |

## Syntax

```setu
build.setu  // runs before compilation, declares generated sources
```

## Meaning

A build script may generate source files and set build flags, but may not modify the compiler.

## Rules

Build scripts run in a sandbox with only the fs effect on the package directory.

## Edge cases and pitfalls

- A build script may write only under build/; a write elsewhere is E7013.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Run once per build; their outputs are cached by hash.

## Diagnostics

Related codes: [E3005](../../02-compiler/diagnostics/E3005.md), [E3006](../../02-compiler/diagnostics/E3006.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Workspaces](workspace.md)
- Next: [Conditional compilation](conditional-compilation.md)
