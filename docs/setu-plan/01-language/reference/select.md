# select

**Doc ID:** LANG-078 | **Type:** language reference | **Owner:** [lang-select-agent](../../05-agents/lang-select-agent.md)

> select waits for the first ready channel operation, optionally with a timeout or a default.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `select` |
| Owner agent | [lang-select-agent](../../05-agents/lang-select-agent.md) |
| Corpus case | C-0078 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
select {
  v from rx => handle(v)
  after 5s => timeout()
}
```

## Meaning

select waits for the first ready channel operation, optionally with a timeout or a default.

## Rules

A select with no ready arm and no default blocks forever; the linter flags an empty select.

## Edge cases and pitfalls

- A select with no default and no timeout can block forever (W1024, E6017).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Go: select; Python: asyncio.wait with FIRST_COMPLETED; JS: Promise.race.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Atomics](atomic.md)
- Next: [Timeouts](timeout.md)
