# Channels

**Doc ID:** LANG-075 | **Type:** language reference | **Owner:** [lang-channels-agent](../../05-agents/lang-channels-agent.md)

> Channels are typed, buffered or unbuffered queues with send and recv.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `channels` |
| Owner agent | [lang-channels-agent](../../05-agents/lang-channels-agent.md) |
| Corpus case | C-0075 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
let (tx, rx) = channel[int](capacity: 16)
tx.send(1)
let v = rx.recv()
```

## Meaning

Channels are typed, buffered or unbuffered queues with send and recv.

## Rules

send on a closed channel is an error; recv on a closed channel returns none.

## Edge cases and pitfalls

- send on a closed channel is an error; recv on a closed channel returns none.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Go: chan; Python: asyncio.Queue; JS: a queue helper; Java: BlockingQueue.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [spawn](spawn.md)
- Next: [Mutex](mutex.md)
