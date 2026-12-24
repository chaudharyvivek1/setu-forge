# Methods and self

**Doc ID:** LANG-035 | **Type:** language reference | **Owner:** [lang-method-decl-agent](../../05-agents/lang-method-decl-agent.md)

> Methods live in an impl block for a type.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `method-decl` |
| Owner agent | [lang-method-decl-agent](../../05-agents/lang-method-decl-agent.md) |
| Corpus case | C-0035 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
impl Point { fn len(self) -> float { ... } }
```

## Meaning

Methods live in an impl block for a type. self is the receiver; mut self allows mutation.

## Rules

A method without self is an associated function and is called as Point.new().

## Edge cases and pitfalls

- A method without self is an associated function and is called as Point.new().
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS/TS: class method; Python: method with self; Java: instance method; Go: receiver func.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Function declarations](function-decl.md)
- Next: [Module declaration](module-decl.md)
