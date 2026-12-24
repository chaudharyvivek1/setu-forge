# await

**Doc ID:** LANG-083 | **Type:** language reference | **Owner:** [lang-await-agent](../../05-agents/lang-await-agent.md)

> await suspends the current task until the future resolves, then yields its value or error.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `await` |
| Owner agent | [lang-await-agent](../../05-agents/lang-await-agent.md) |
| Corpus case | C-0083 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
let data = await fetch(url)
```

## Meaning

await suspends the current task until the future resolves, then yields its value or error.

## Rules

await is only valid inside an async function or an agent task block.

## Edge cases and pitfalls

- await is valid only inside an async function or an agent task block.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: await; Python: await; Java: future.get; Rust: .await.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Task groups](task-groups.md)
- Next: [Parallel for](parallel-for.md)
