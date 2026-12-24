# Guard clauses

**Doc ID:** LANG-054 | **Type:** language reference | **Owner:** [lang-guard-clause-agent](../../05-agents/lang-guard-clause-agent.md)

> guard unwraps an optional or a Result and exits early on the else branch, which must diverge.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `guard-clause` |
| Owner agent | [lang-guard-clause-agent](../../05-agents/lang-guard-clause-agent.md) |
| Corpus case | C-0054 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
guard let user = find(id) else { return NotFound }
```

## Meaning

guard unwraps an optional or a Result and exits early on the else branch, which must diverge.

## Rules

Guards keep the happy path unindented; the linter suggests one for nested if-let depth above two.

## Edge cases and pitfalls

- The else branch must diverge: a guard that falls through is a compile error.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to an if with an early return.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [defer](defer.md)
- Next: [Comprehensions](comprehension.md)
