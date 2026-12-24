# Recursion and tail calls

**Doc ID:** LANG-062 | **Type:** language reference | **Owner:** [lang-recursion-agent](../../05-agents/lang-recursion-agent.md)

> Recursion is unrestricted.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `recursion` |
| Owner agent | [lang-recursion-agent](../../05-agents/lang-recursion-agent.md) |
| Corpus case | C-0062 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
fn fact(n: int) -> int { if n <= 1 { 1 } else { n * fact(n - 1) } }
```

## Meaning

Recursion is unrestricted. A tail call is marked @tailcall and must be in tail position.

## Rules

Only @tailcall is guaranteed to be optimised; plain recursion is not, and the cost model says so.

## Edge cases and pitfalls

- Only @tailcall is guaranteed to be optimised; plain recursion is not.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS/Python: no TCO, so @tailcall lowers to a loop; Rust/Java/Go keep the call.

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Higher-order functions](higher-order.md)
- Next: [Inline functions](inline.md)
