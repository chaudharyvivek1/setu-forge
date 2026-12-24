# Named arguments

**Doc ID:** LANG-058 | **Type:** language reference | **Owner:** [lang-named-args-agent](../../05-agents/lang-named-args-agent.md)

> Call sites may name arguments, which must match the declaration.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `named-args` |
| Owner agent | [lang-named-args-agent](../../05-agents/lang-named-args-agent.md) |
| Corpus case | C-0058 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
connect(host: "db", port: 5433)
```

## Meaning

Call sites may name arguments, which must match the declaration. Positional and named cannot be mixed after the first named argument.

## Rules

Named arguments are the main readability tool for long parameter lists and are stable across reordering.

## Edge cases and pitfalls

- Positional and named arguments cannot be mixed after the first named argument.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to positional order before codegen.

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Default arguments](default-args.md)
- Next: [Variadic parameters](variadics.md)
