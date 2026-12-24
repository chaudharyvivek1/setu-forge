# Cancellation

**Doc ID:** LANG-080 | **Type:** language reference | **Owner:** [lang-cancellation-agent](../../05-agents/lang-cancellation-agent.md)

> A CancelToken lets a caller stop a task.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `cancellation` |
| Owner agent | [lang-cancellation-agent](../../05-agents/lang-cancellation-agent.md) |
| Corpus case | C-0080 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
fn work(ctx: CancelToken) -> unit { ctx.check()? ... }
```

## Meaning

A CancelToken lets a caller stop a task. check() returns an error once cancelled.

## Rules

Cancellation is not an exception: it is a normal Err that the caller handles.

## Edge cases and pitfalls

- A cancellation is an Err, not an exception; an empty catch swallows it (E6024).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Go: context.Context; Python: asyncio cancellation; JS: AbortSignal.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Timeouts](timeout.md)
- Next: [Shared state](shared-state.md)
