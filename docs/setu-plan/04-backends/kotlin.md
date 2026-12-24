# Kotlin 1.9 backend

**Doc ID:** BACK-010 | **Type:** backend | **Owner:** [backend-kotlin-agent](../05-agents/backend-kotlin-agent.md)

> Target for Android.

| At a glance | |
|---|---|
| Status | beta |
| Runtime | JVM 21 / Kotlin 1.9 |
| Backend agent | [backend-kotlin-agent](../05-agents/backend-kotlin-agent.md) |
| Conformance agent | [conform-kotlin-agent](../05-agents/conform-kotlin-agent.md) |
| Toolchain pin | JVM 21 / Kotlin 1.9 |

## Mapping

Emits data classes, sealed classes, coroutines.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | coroutines |
| threads | yes |
| generics | erased on the JVM |
| dynamic dispatch | interface |
| reflection | kotlin-reflect |
| filesystem | java.nio |
| network | OkHttp shim |
| exceptions | throw at the boundary only |
| defer | use { } |
| source map | full |

## Conformance

The backend passes the shared corpus before it is marked stable. Current status: beta.

## Limits

Any construct the target cannot express is a compile error naming the target (E8xxx), never a silent change.
A feature the target lacks is listed in the matrix above; the compiler guards it with `when target`.

## Acceptance checks

- The corpus passes on this target in CI.
- Emitted source re-parses with the target's own parser.
- A source map maps every generated range back to a Setu range.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Swift 5.10 backend](swift.md)
- Next: [PHP 8.3 backend](php.md)
