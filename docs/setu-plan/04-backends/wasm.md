# WebAssembly backend

**Doc ID:** BACK-015 | **Type:** backend | **Owner:** [backend-wasm-agent](../05-agents/backend-wasm-agent.md)

> Target for sandboxed plugins and edge functions.

| At a glance | |
|---|---|
| Status | experimental |
| Runtime | WASI preview 2 |
| Backend agent | [backend-wasm-agent](../05-agents/backend-wasm-agent.md) |
| Conformance agent | [conform-wasm-agent](../05-agents/conform-wasm-agent.md) |
| Toolchain pin | WASI preview 2 |

## Mapping

Emits a linear-memory module with a small runtime for strings and lists.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | host calls |
| threads | shared memory (optional) |
| generics | monomorphised |
| dynamic dispatch | table dispatch |
| reflection | no |
| filesystem | wasi |
| network | wasi sockets |
| exceptions | trap plus Result |
| defer | Drop in the runtime |
| source map | full |

## Conformance

The backend passes the shared corpus before it is marked stable. Current status: experimental.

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
- Previous: [SQL backend](sql.md)
- Next: [Dart 3 backend](dart.md)
