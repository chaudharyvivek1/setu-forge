# Time effect

**Doc ID:** LANG-094 | **Type:** language reference | **Owner:** [lang-time-effect-agent](../../05-agents/lang-time-effect-agent.md)

> time covers the wall clock and timers.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `time-effect` |
| Owner agent | [lang-time-effect-agent](../../05-agents/lang-time-effect-agent.md) |
| Corpus case | C-0094 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
fn now() -> Instant effect [time]
```

## Meaning

time covers the wall clock and timers. Tests supply a virtual clock.

## Rules

Reading time inside a pure function is a type error, which makes replay-based debugging possible.

## Edge cases and pitfalls

- Reading the clock inside a pure function is a type error, which is what makes replay work.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Handler supplies the clock; production uses the system clock.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Randomness effect](random-effect.md)
- Next: [Effect handlers](effect-handlers.md)
