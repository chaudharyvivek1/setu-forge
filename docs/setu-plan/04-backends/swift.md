# Swift 5.10 backend

**Doc ID:** BACK-009 | **Type:** backend | **Owner:** [backend-swift-agent](../05-agents/backend-swift-agent.md)

> Target for Apple platforms.

| At a glance | |
|---|---|
| Status | beta |
| Runtime | Swift 5.10 |
| Backend agent | [backend-swift-agent](../05-agents/backend-swift-agent.md) |
| Conformance agent | [conform-swift-agent](../05-agents/conform-swift-agent.md) |
| Toolchain pin | Swift 5.10 |

## Mapping

Emits structs, enums with associated values, async/await.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | async/await |
| threads | DispatchQueue |
| generics | native |
| dynamic dispatch | existential |
| reflection | Mirror |
| filesystem | FileManager |
| network | URLSession |
| exceptions | throws |
| defer | defer |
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
- Previous: [C++20 backend](cpp.md)
- Next: [Kotlin 1.9 backend](kotlin.md)
