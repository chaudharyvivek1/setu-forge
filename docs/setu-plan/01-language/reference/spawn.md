# spawn

**Doc ID:** LANG-074 | **Type:** language reference | **Owner:** [lang-spawn-agent](../../05-agents/lang-spawn-agent.md)

> spawn starts a task and returns a Task[T] handle.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `spawn` |
| Owner agent | [lang-spawn-agent](../../05-agents/lang-spawn-agent.md) |
| Corpus case | C-0074 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
let task = spawn { compute(x) }
```

## Meaning

spawn starts a task and returns a Task[T] handle. The task runs on the runtime's scheduler.

## Rules

A spawned closure may not capture a reference to a local mut binding; capture by value is required.

## Edge cases and pitfalls

- A spawned closure may not capture a reference to a local mut binding; capture by value.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: queueMicrotask/Promise; Python: asyncio.create_task; Java: ExecutorService; Go: goroutine.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Diagnostic annotations](diagnostic-annotation.md)
- Next: [Channels](channels.md)
