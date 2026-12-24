# Timeouts

**Doc ID:** LANG-079 | **Type:** language reference | **Owner:** [lang-timeout-agent](../../05-agents/lang-timeout-agent.md)

> timeout runs a block and cancels it if it exceeds the given duration.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `timeout` |
| Owner agent | [lang-timeout-agent](../../05-agents/lang-timeout-agent.md) |
| Corpus case | C-0079 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
timeout(2s) { fetch(url) }
```

## Meaning

timeout runs a block and cancels it if it exceeds the given duration.

## Rules

Cancellation is cooperative: the block must check the cancellation token at await points.

## Edge cases and pitfalls

- Cancellation is cooperative: a block that never checks the token cannot be stopped.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Python: asyncio.timeout; JS: AbortController; Java: orTimeout; Go: context.WithTimeout.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [select](select.md)
- Next: [Cancellation](cancellation.md)
