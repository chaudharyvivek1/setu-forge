# Go 1.22 backend

**Doc ID:** BACK-005 | **Type:** backend | **Owner:** [backend-go-agent](../05-agents/backend-go-agent.md)

> Target for small static binaries.

| At a glance | |
|---|---|
| Status | stable |
| Runtime | Go 1.22 |
| Backend agent | [backend-go-agent](../05-agents/backend-go-agent.md) |
| Conformance agent | [conform-go-agent](../05-agents/conform-go-agent.md) |
| Toolchain pin | Go 1.22 |

## Mapping

Emits structs, interfaces, error returns; generics for monomorphised types.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | goroutines |
| threads | yes |
| generics | native generics |
| dynamic dispatch | interface |
| reflection | reflect package |
| filesystem | os |
| network | net/http |
| exceptions | error return |
| defer | defer |
| source map | line table only |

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
- Previous: [Java 21 backend](java.md)
- Next: [Rust 1.80 backend](rust.md)
