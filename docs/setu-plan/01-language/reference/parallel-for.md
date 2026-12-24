# Parallel for

**Doc ID:** LANG-084 | **Type:** language reference | **Owner:** [lang-parallel-for-agent](../../05-agents/lang-parallel-for-agent.md)

> par for runs the iterations in parallel and waits for all of them to finish.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `parallel-for` |
| Owner agent | [lang-parallel-for-agent](../../05-agents/lang-parallel-for-agent.md) |
| Corpus case | C-0084 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
par for i in 0..n { out[i] = compute(i) }
```

## Meaning

par for runs the iterations in parallel and waits for all of them to finish.

## Rules

The body may only write to distinct indices; a shared write is rejected by the checker.

## Edge cases and pitfalls

- The body may only write to distinct indices; a shared write is rejected (E6021).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Python: a thread pool map; JS: Promise.all on chunks; Java: parallelStream; Go: errgroup.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [await](await.md)
- Next: [Actors](actor.md)
