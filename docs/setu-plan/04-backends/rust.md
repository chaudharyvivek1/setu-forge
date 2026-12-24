# Rust 1.80 backend

**Doc ID:** BACK-006 | **Type:** backend | **Owner:** [backend-rust-agent](../05-agents/backend-rust-agent.md)

> Target for native performance and memory safety.

| At a glance | |
|---|---|
| Status | beta |
| Runtime | Rust 1.80 |
| Backend agent | [backend-rust-agent](../05-agents/backend-rust-agent.md) |
| Conformance agent | [conform-rust-agent](../05-agents/conform-rust-agent.md) |
| Toolchain pin | Rust 1.80 |

## Mapping

Emits enums, traits, Result, and uses Arc<Mutex<T>> for Shared.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | async fn plus tokio shim |
| threads | std::thread |
| generics | native |
| dynamic dispatch | dyn Trait |
| reflection | none (compile time only) |
| filesystem | std::fs |
| network | std::net |
| exceptions | Result only |
| defer | Drop |
| source map | line table only |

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
- Previous: [Go 1.22 backend](go.md)
- Next: [C# 12 backend](csharp.md)
