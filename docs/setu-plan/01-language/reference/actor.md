# Actors

**Doc ID:** LANG-085 | **Type:** language reference | **Owner:** [lang-actor-agent](../../05-agents/lang-actor-agent.md)

> An actor owns its state and processes one message at a time, which removes data races by construction.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `actor` |
| Owner agent | [lang-actor-agent](../../05-agents/lang-actor-agent.md) |
| Corpus case | C-0085 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
actor Counter { state n: int; fn inc() -> int { self.n += 1; self.n } }
```

## Meaning

An actor owns its state and processes one message at a time, which removes data races by construction.

## Rules

Actor methods are asynchronous from the caller's point of view and return a Task.

## Edge cases and pitfalls

- Actor state is private: reading a field from outside is E6019, not a warning.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Go: a goroutine with a channel; Python: asyncio queue worker; Java: an executor with a mailbox.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Parallel for](parallel-for.md)
- Next: [Effect declarations](effect-decl.md)
