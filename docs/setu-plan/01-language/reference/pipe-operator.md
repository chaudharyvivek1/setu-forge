# Pipe operator

**Doc ID:** LANG-014 | **Type:** language reference | **Owner:** [lang-pipe-operator-agent](../../05-agents/lang-pipe-operator-agent.md)

> The pipe passes the left value as the first argument of the right call.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `pipe-operator` |
| Owner agent | [lang-pipe-operator-agent](../../05-agents/lang-pipe-operator-agent.md) |
| Corpus case | C-0014 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
xs |> filter(fn(x) => x > 0) |> map(fn(x) => x * 2)
```

## Meaning

The pipe passes the left value as the first argument of the right call. It reads left to right.

## Rules

Pipe chains are printed back with the same layout, so formatted and source code agree.

## Edge cases and pitfalls

- The pipe passes the value as the first argument, so a function whose data is the second parameter needs a closure.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to nested calls before codegen; no runtime cost.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Operator precedence and associativity](operator-precedence.md)
- Next: [Primitive types](primitive-types.md)
