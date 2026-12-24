# while loops

**Doc ID:** LANG-047 | **Type:** language reference | **Owner:** [lang-while-loop-agent](../../05-agents/lang-while-loop-agent.md)

> while repeats while the condition is true.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `while-loop` |
| Owner agent | [lang-while-loop-agent](../../05-agents/lang-while-loop-agent.md) |
| Corpus case | C-0047 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
while queue.len() > 0 { process(queue.pop()) }
```

## Meaning

while repeats while the condition is true. There is no do-while form.

## Rules

A while loop with no side effect in the body is a lint error (likely an infinite loop).

## Edge cases and pitfalls

- A while body with no side effect is a lint error: likely an infinite loop.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

All targets have a direct mapping.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [for loops](for-loop.md)
- Next: [break and continue](loop-control.md)
