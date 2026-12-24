# Version constraints

**Doc ID:** LANG-098 | **Type:** language reference | **Owner:** [lang-version-constraints-agent](../../05-agents/lang-version-constraints-agent.md)

> Dependencies use semantic version ranges.

| At a glance | |
|---|---|
| Group | modules |
| Reference id | `version-constraints` |
| Owner agent | [lang-version-constraints-agent](../../05-agents/lang-version-constraints-agent.md) |
| Corpus case | C-0098 |
| Grammar | [packages.md](../grammar/packages.md) |

## Syntax

```setu
dep json = "^1.4"   dep http = ">=2.0, <3.0"
```

## Meaning

Dependencies use semantic version ranges. The lock file pins exact versions for reproducible builds.

## Rules

Two incompatible constraints on one package are a resolution error listing both requesters.

## Edge cases and pitfalls

- Two incompatible constraints on one package are a resolution error that lists both requesters.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

No runtime effect; resolved before the build starts.

## Diagnostics

Related codes: [E3005](../../02-compiler/diagnostics/E3005.md), [E3006](../../02-compiler/diagnostics/E3006.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Module resolution](module-resolution.md)
- Next: [Workspaces](workspace.md)
