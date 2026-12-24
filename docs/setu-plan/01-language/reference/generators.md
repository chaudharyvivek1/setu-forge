# Generators

**Doc ID:** LANG-065 | **Type:** language reference | **Owner:** [lang-generators-agent](../../05-agents/lang-generators-agent.md)

> A function containing yield returns an Iterator.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `generators` |
| Owner agent | [lang-generators-agent](../../05-agents/lang-generators-agent.md) |
| Corpus case | C-0065 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
fn ids() -> Iterator[int] { yield 1; yield 2 }
```

## Meaning

A function containing yield returns an Iterator. Values are produced lazily on demand.

## Rules

A generator may be used once; calling next() after it is exhausted returns none.

## Edge cases and pitfalls

- A generator is consumed once; calling next() after it is exhausted returns none.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: generator function; Python: yield; Java: Iterator; Rust: impl Iterator.

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Async functions](async-fn.md)
- Next: [Error values](error-values.md)
