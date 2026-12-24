# C++20 backend

**Doc ID:** BACK-008 | **Type:** backend | **Owner:** [backend-cpp-agent](../05-agents/backend-cpp-agent.md)

> Target for embedded and game engines.

| At a glance | |
|---|---|
| Status | beta |
| Runtime | GCC 13 / Clang 17 |
| Backend agent | [backend-cpp-agent](../05-agents/backend-cpp-agent.md) |
| Conformance agent | [conform-cpp-agent](../05-agents/conform-cpp-agent.md) |
| Toolchain pin | GCC 13 / Clang 17 |

## Mapping

Emits value types, std::variant, std::expected, RAII for defer.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | shim (no standard runtime) |
| threads | std::thread |
| generics | templates, monomorphised |
| dynamic dispatch | virtual or std::variant |
| reflection | none |
| filesystem | std::filesystem |
| network | shim socket |
| exceptions | std::expected |
| defer | RAII |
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
- Previous: [C# 12 backend](csharp.md)
- Next: [Swift 5.10 backend](swift.md)
