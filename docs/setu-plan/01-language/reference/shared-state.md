# Shared state

**Doc ID:** LANG-081 | **Type:** language reference | **Owner:** [lang-shared-state-agent](../../05-agents/lang-shared-state-agent.md)

> Shared[T] is an atomically reference-counted value that may be sent between tasks.

| At a glance | |
|---|---|
| Group | concurrency |
| Reference id | `shared-state` |
| Owner agent | [lang-shared-state-agent](../../05-agents/lang-shared-state-agent.md) |
| Corpus case | C-0081 |
| Grammar | [concurrency.md](../grammar/concurrency.md) |

## Syntax

```setu
let shared = Shared.new(User { ... })
```

## Meaning

Shared[T] is an atomically reference-counted value that may be sent between tasks.

## Rules

Mutating through Shared requires a lock or an atomic field; the type system enforces the rule.

## Edge cases and pitfalls

- Mutating a Shared[T] field requires a mutex or an atomic; a plain write is E6006.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: SharedArrayBuffer; Python: no true sharing (copy); Java: AtomicReference; Rust: Arc<Mutex<T>>.

## Diagnostics

Related codes: [E6003](../../02-compiler/diagnostics/E6003.md), [E6012](../../02-compiler/diagnostics/E6012.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Cancellation](cancellation.md)
- Next: [Task groups](task-groups.md)
