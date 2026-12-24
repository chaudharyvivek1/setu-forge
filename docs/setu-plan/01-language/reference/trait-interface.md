# Traits and interfaces

**Doc ID:** LANG-025 | **Type:** language reference | **Owner:** [lang-trait-interface-agent](../../05-agents/lang-trait-interface-agent.md)

> A trait is a set of method signatures a type may implement.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `trait-interface` |
| Owner agent | [lang-trait-interface-agent](../../05-agents/lang-trait-interface-agent.md) |
| Corpus case | C-0025 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
trait Printable { fn to_text(self) -> string }
```

## Meaning

A trait is a set of method signatures a type may implement. Dispatch is static unless marked dyn.

## Rules

dyn Trait allocates and boxes; the cost model flags it in hot paths.

## Edge cases and pitfalls

- dyn Trait allocates; the cost report flags it in a hot path.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

TS: interface; Python: Protocol; Java: interface; Go: interface; Rust: trait.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Opaque types](opaque-type.md)
- Next: [Type parameter bounds](type-parameters.md)
