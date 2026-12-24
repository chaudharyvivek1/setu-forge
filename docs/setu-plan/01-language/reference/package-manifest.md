# Package manifest

**Doc ID:** LANG-096 | **Type:** language reference | **Owner:** [lang-package-manifest-agent](../../05-agents/lang-package-manifest-agent.md)

> setu.toml declares the package name, version, targets and dependencies.

| At a glance | |
|---|---|
| Group | modules |
| Reference id | `package-manifest` |
| Owner agent | [lang-package-manifest-agent](../../05-agents/lang-package-manifest-agent.md) |
| Corpus case | C-0096 |
| Grammar | [packages.md](../grammar/packages.md) |

## Syntax

```setu
name = "billing"
version = "0.4.1"
targets = ["js", "py", "java"]
```

## Meaning

setu.toml declares the package name, version, targets and dependencies.

## Rules

The manifest is the only place a version constraint may appear.

## Edge cases and pitfalls

- An unknown key in setu.toml is an error, so a typo cannot silently disable a setting.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Read by the package manager and the build driver, never by a backend.

## Diagnostics

Related codes: [E3005](../../02-compiler/diagnostics/E3005.md), [E3006](../../02-compiler/diagnostics/E3006.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Effect handlers](effect-handlers.md)
- Next: [Module resolution](module-resolution.md)
