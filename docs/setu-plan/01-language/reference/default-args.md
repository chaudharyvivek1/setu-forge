# Default arguments

**Doc ID:** LANG-057 | **Type:** language reference | **Owner:** [lang-default-args-agent](../../05-agents/lang-default-args-agent.md)

> Default values must be compile-time constants and are evaluated at each call.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `default-args` |
| Owner agent | [lang-default-args-agent](../../05-agents/lang-default-args-agent.md) |
| Corpus case | C-0057 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
fn connect(host: string, port: int = 5432) -> Conn
```

## Meaning

Default values must be compile-time constants and are evaluated at each call.

## Rules

A default that reads the environment is an error; use an Option parameter instead.

## Edge cases and pitfalls

- A default must be a compile-time constant: reading the environment is an error.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: default parameter; Python: default parameter; Java: overload; Go: no default (generated wrapper).

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Closures](closures.md)
- Next: [Named arguments](named-args.md)
