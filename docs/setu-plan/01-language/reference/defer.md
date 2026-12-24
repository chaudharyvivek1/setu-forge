# defer

**Doc ID:** LANG-053 | **Type:** language reference | **Owner:** [lang-defer-agent](../../05-agents/lang-defer-agent.md)

> defer runs the expression when the enclosing block exits, in reverse order of declaration.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `defer` |
| Owner agent | [lang-defer-agent](../../05-agents/lang-defer-agent.md) |
| Corpus case | C-0053 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
let f = open(p)
defer f.close()
```

## Meaning

defer runs the expression when the enclosing block exits, in reverse order of declaration.

## Rules

A defer that captures a mut binding sees the value at the time of the exit, not at declaration.

## Edge cases and pitfalls

- A defer that captures a mut binding sees its value at block exit, not at declaration.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Go: defer; Python: with/finally; JS: try/finally; Java: try-with-resources; Rust: Drop.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [try and catch](try-catch.md)
- Next: [Guard clauses](guard-clause.md)
