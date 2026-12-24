# Struct types

**Doc ID:** LANG-017 | **Type:** language reference | **Owner:** [lang-struct-type-agent](../../05-agents/lang-struct-type-agent.md)

> Structs are nominal product types with named fields.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `struct-type` |
| Owner agent | [lang-struct-type-agent](../../05-agents/lang-struct-type-agent.md) |
| Corpus case | C-0017 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
struct Point { x: float, y: float }
```

## Meaning

Structs are nominal product types with named fields. Field order is part of the layout contract.

## Rules

Structs are copied by value unless marked shared. Field mutation requires mut.

## Edge cases and pitfalls

- Field order is part of the layout contract; reordering fields is a breaking change for the FFI.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS/TS: class or interface plus a factory; Python: dataclass; Java: record; Go: struct; Rust: struct.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Local type inference](type-inference.md)
- Next: [Enum and sum types](enum-type.md)
