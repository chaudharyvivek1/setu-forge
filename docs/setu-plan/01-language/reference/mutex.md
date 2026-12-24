# Mutex

**Doc ID:** LANG-076 | **Type:** language reference | **Owner:** [lang-mutex-agent](../../05-agents/lang-mutex-agent.md)

> A mutex guards a value.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `mutex` |
| Owner agent | [lang-mutex-agent](../../05-agents/lang-mutex-agent.md) |
| Corpus case | C-0076 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
let m = Mutex.new(0)
let v = m.with(|x| x + 1)
```

## Meaning

A mutex guards a value. with takes the lock, runs the closure and releases it even on error.

## Rules

Lock order is declared per type to prevent deadlock; the checker rejects a cycle.

## Edge cases and pitfalls

- Lock order is declared per type, so a cycle between two types is a compile error (E6010).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Python: threading.Lock; Java: ReentrantLock; JS: a single-threaded no-op; Go: sync.Mutex.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Channels](channels.md)
- Next: [Atomics](atomic.md)
