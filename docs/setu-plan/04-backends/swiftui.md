# SwiftUI UI target

**Doc ID:** BACK-018 | **Type:** backend | **Owner:** [backend-swiftui-agent](../05-agents/backend-swiftui-agent.md)

> Declarative UI mapping for the Swift target.

| At a glance | |
|---|---|
| Status | planned |
| Runtime | SwiftUI |
| Backend agent | [backend-swiftui-agent](../05-agents/backend-swiftui-agent.md) |
| Conformance agent | [conform-swiftui-agent](../05-agents/conform-swiftui-agent.md) |
| Toolchain pin | SwiftUI |

## Mapping

Planned; not before the Swift backend is stable.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | inherits Swift |
| threads | main actor |
| generics | native |
| dynamic dispatch | view builder |
| reflection | no |
| filesystem | no (sandbox) |
| network | URLSession |
| exceptions | throws |
| defer | no |
| source map | not applicable |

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
- Previous: [Zig 0.13 backend](zig.md)
