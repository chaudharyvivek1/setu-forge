# Workspaces

**Doc ID:** LANG-099 | **Type:** language reference | **Owner:** [lang-workspace-agent](../../05-agents/lang-workspace-agent.md)

> A workspace groups packages that are built and tested together with one lock file.

| At a glance | |
|---|---|
| Group | modules |
| Reference id | `workspace` |
| Owner agent | [lang-workspace-agent](../../05-agents/lang-workspace-agent.md) |
| Corpus case | C-0099 |
| Grammar | [packages.md](../grammar/packages.md) |

## Syntax

```setu
workspace "setu-workspace" {
  members = ["compiler", "stdlib", "cli"]
}
```

## Meaning

A workspace groups packages that are built and tested together with one lock file.

## Rules

A workspace member may depend on a sibling by path; the version is still recorded in the lock.

## Edge cases and pitfalls

- A workspace member may depend on a sibling by path; the version is still recorded in the lock.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

The build driver schedules member builds in dependency order.

## Diagnostics

Related codes: [E3005](../../02-compiler/diagnostics/E3005.md), [E3006](../../02-compiler/diagnostics/E3006.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Version constraints](version-constraints.md)
- Next: [Build scripts](build-script.md)
