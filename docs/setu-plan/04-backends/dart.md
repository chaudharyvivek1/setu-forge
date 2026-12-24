# Dart 3 backend

**Doc ID:** BACK-016 | **Type:** backend | **Owner:** [backend-dart-agent](../05-agents/backend-dart-agent.md)

> Target for Flutter apps.

| At a glance | |
|---|---|
| Status | planned |
| Runtime | Dart 3 |
| Backend agent | [backend-dart-agent](../05-agents/backend-dart-agent.md) |
| Conformance agent | [conform-dart-agent](../05-agents/conform-dart-agent.md) |
| Toolchain pin | Dart 3 |

## Mapping

Planned for phase 5; depends on the generics monomorphiser.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | async/await |
| threads | isolates |
| generics | native |
| dynamic dispatch | interface |
| reflection | no (codegen) |
| filesystem | dart:io |
| network | dart:io |
| exceptions | throw |
| defer | try/finally |
| source map | full |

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
- Previous: [WebAssembly backend](wasm.md)
- Next: [Zig 0.13 backend](zig.md)
