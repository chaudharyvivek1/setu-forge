# Zig 0.13 backend

**Doc ID:** BACK-017 | **Type:** backend | **Owner:** [backend-zig-agent](../05-agents/backend-zig-agent.md)

> Target for bare-metal and tiny binaries.

| At a glance | |
|---|---|
| Status | planned |
| Runtime | Zig 0.13 |
| Backend agent | [backend-zig-agent](../05-agents/backend-zig-agent.md) |
| Conformance agent | [conform-zig-agent](../05-agents/conform-zig-agent.md) |
| Toolchain pin | Zig 0.13 |

## Mapping

Planned; needs the C ABI lowering finished first.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | no (planned) |
| threads | std.Thread |
| generics | comptime |
| dynamic dispatch | tagged union |
| reflection | comptime |
| filesystem | std.fs |
| network | std.net |
| exceptions | error union |
| defer | defer |
| source map | line table only |

## Conformance

The backend passes the shared corpus before it is marked stable. Current status: planned.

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
- Previous: [Dart 3 backend](dart.md)
- Next: [SwiftUI UI target](swiftui.md)
