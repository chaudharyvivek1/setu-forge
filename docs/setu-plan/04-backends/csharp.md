# C# 12 backend

**Doc ID:** BACK-007 | **Type:** backend | **Owner:** [backend-csharp-agent](../05-agents/backend-csharp-agent.md)

> Target for Windows and Unity workloads.

| At a glance | |
|---|---|
| Status | beta |
| Runtime | dotnet 8 |
| Backend agent | [backend-csharp-agent](../05-agents/backend-csharp-agent.md) |
| Conformance agent | [conform-csharp-agent](../05-agents/conform-csharp-agent.md) |
| Toolchain pin | dotnet 8 |

## Mapping

Emits records, pattern matching, nullable reference types.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | Task |
| threads | yes |
| generics | native |
| dynamic dispatch | interface |
| reflection | System.Reflection |
| filesystem | System.IO |
| network | HttpClient |
| exceptions | throw at the boundary only |
| defer | using |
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
- Previous: [Rust 1.80 backend](rust.md)
- Next: [C++20 backend](cpp.md)
