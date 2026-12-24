# try and catch

**Doc ID:** LANG-052 | **Type:** language reference | **Owner:** [lang-try-catch-agent](../../05-agents/lang-try-catch-agent.md)

> try runs a block and catches the listed error types.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `try-catch` |
| Owner agent | [lang-try-catch-agent](../../05-agents/lang-try-catch-agent.md) |
| Corpus case | C-0052 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
try { risky() } catch e: IoError { log(e) }
```

## Meaning

try runs a block and catches the listed error types. Catch clauses are matched in order and must be exhaustive.

## Rules

A catch binding is typed by its clause; there is no untyped catch-all.

## Edge cases and pitfalls

- Catch clauses are matched in order and must be exhaustive; a catch-all hides error types (W1028).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: try/catch; Python: try/except; Java: try/catch; Go: explicit error check.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Throw and panic](throw.md)
- Next: [defer](defer.md)
