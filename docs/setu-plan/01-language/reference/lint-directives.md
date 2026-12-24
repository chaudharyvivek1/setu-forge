# Lint directives

**Doc ID:** LANG-111 | **Type:** language reference | **Owner:** [lang-lint-directives-agent](../../05-agents/lang-lint-directives-agent.md)

> Lint directives silence or add a diagnostic at a precise location.

| At a glance | |
|---|---|
| Group | metaprogramming |
| Reference id | `lint-directives` |
| Owner agent | [lang-lint-directives-agent](../../05-agents/lang-lint-directives-agent.md) |
| Corpus case | C-0111 |
| Grammar | [macros.md](../grammar/macros.md) |

## Syntax

```setu
@allow(unused_variable)
@warn(deprecated: "use parse_int")
```

## Meaning

Lint directives silence or add a diagnostic at a precise location. A bare file-level allow needs a reason.

## Rules

The allow list is audited by CI: every new allow must carry a justification comment.

## Edge cases and pitfalls

- A bare file-level @allow needs a reason comment; CI audits every new allow.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Consumed by the lint pass; erased in codegen.

## Diagnostics

Related codes: [E3024](../../02-compiler/diagnostics/E3024.md), [E3025](../../02-compiler/diagnostics/E3025.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Macro hygiene](macro-hygiene.md)
- Next: [Agent blocks](agent-block.md)
