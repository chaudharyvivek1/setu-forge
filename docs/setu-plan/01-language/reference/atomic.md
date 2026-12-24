# Atomics

**Doc ID:** LANG-077 | **Type:** language reference | **Owner:** [lang-atomic-agent](../../05-agents/lang-atomic-agent.md)

> Atomics provide lock-free read-modify-write on int, bool and pointer-sized values.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `atomic` |
| Owner agent | [lang-atomic-agent](../../05-agents/lang-atomic-agent.md) |
| Corpus case | C-0077 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
let counter: atomic[int] = 0
counter.fetch_add(1)
```

## Meaning

Atomics provide lock-free read-modify-write on int, bool and pointer-sized values.

## Rules

Atomic operations are sequentially consistent unless the memory_order argument says otherwise.

## Edge cases and pitfalls

- An atomic operation is sequentially consistent unless the memory_order argument says otherwise.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Java: AtomicInteger; Go: sync/atomic; JS: Atomics on SharedArrayBuffer; Python: a lock-backed wrapper.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Mutex](mutex.md)
- Next: [select](select.md)
