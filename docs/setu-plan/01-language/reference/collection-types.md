# Collection types

**Doc ID:** LANG-030 | **Type:** language reference | **Owner:** [lang-collection-types-agent](../../05-agents/lang-collection-types-agent.md)

> The standard collections are list, map, set, queue and deque, each with a documented complexity table.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `collection-types` |
| Owner agent | [lang-collection-types-agent](../../05-agents/lang-collection-types-agent.md) |
| Corpus case | C-0030 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
list[T]  map[K, V]  set[T]  queue[T]  deque[T]
```

## Meaning

The standard collections are list, map, set, queue and deque, each with a documented complexity table.

## Rules

Custom collections must implement Iterable and Len to work with for and the standard library.

## Edge cases and pitfalls

- A custom collection needs Iterable and Len before for and the standard library accept it.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Mapped to the target's native collection with the wrapper notes in 03-stdlib/collections.md.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Never type](never-type.md)
- Next: [Immutable let bindings](let-binding.md)
