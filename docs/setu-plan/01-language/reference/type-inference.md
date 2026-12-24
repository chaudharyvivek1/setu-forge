# Local type inference

**Doc ID:** LANG-016 | **Type:** language reference | **Owner:** [lang-type-inference-agent](../../05-agents/lang-type-inference-agent.md)

> let infers from the initialiser.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `type-inference` |
| Owner agent | [lang-type-inference-agent](../../05-agents/lang-type-inference-agent.md) |
| Corpus case | C-0016 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
let total = 0          // int, inferred
let items = []         // needs an annotation
```

## Meaning

let infers from the initialiser. Function signatures are always written out in full.

## Rules

Inference is local to a function body; there is no whole-program inference, which keeps errors near their cause.

## Edge cases and pitfalls

- Inference never crosses a function boundary: a signature is always written out.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

No runtime effect; inference happens in the type checker before lowering.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Primitive types](primitive-types.md)
- Next: [Struct types](struct-type.md)
