# Java 21 backend

**Doc ID:** BACK-004 | **Type:** backend | **Owner:** [backend-java-agent](../05-agents/backend-java-agent.md)

> Primary target for enterprise services.

| At a glance | |
|---|---|
| Status | stable |
| Runtime | JVM 21 |
| Backend agent | [backend-java-agent](../05-agents/backend-java-agent.md) |
| Conformance agent | [conform-java-agent](../05-agents/conform-java-agent.md) |
| Toolchain pin | JVM 21 |

## Mapping

Emits records, sealed interfaces, switch expressions, virtual threads.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | virtual threads, CompletableFuture |
| threads | yes |
| generics | reified via wrappers |
| dynamic dispatch | sealed interface plus instanceof |
| reflection | java.lang.reflect |
| filesystem | java.nio |
| network | java.net.http |
| exceptions | throw at the boundary only |
| defer | try-with-resources |
| source map | full |

## Conformance

The backend passes the shared corpus before it is marked stable. Current status: stable.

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
- Previous: [Python 3.12 backend](py.md)
- Next: [Go 1.22 backend](go.md)
