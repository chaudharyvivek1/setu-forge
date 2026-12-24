# Async functions

**Doc ID:** LANG-064 | **Type:** language reference | **Owner:** [lang-async-fn-agent](../../05-agents/lang-async-fn-agent.md)

> async marks a function that may suspend.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `async-fn` |
| Owner agent | [lang-async-fn-agent](../../05-agents/lang-async-fn-agent.md) |
| Corpus case | C-0064 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
async fn fetch(url: string) -> Result[bytes, NetError]
```

## Meaning

async marks a function that may suspend. Calling it returns a future that must be awaited.

## Rules

An async function may only call async functions inside an await or a spawn.

## Edge cases and pitfalls

- An async function may only call another async function inside an await or a spawn.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: async/await; Python: async def; Java: CompletableFuture; Rust: async fn; Go: plain func plus channel.

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Inline functions](inline.md)
- Next: [Generators](generators.md)
