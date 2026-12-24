# Lua 5.4 backend

**Doc ID:** BACK-013 | **Type:** backend | **Owner:** [backend-lua-agent](../05-agents/backend-lua-agent.md)

> Target for embedded scripting.

| At a glance | |
|---|---|
| Status | experimental |
| Runtime | Lua 5.4 |
| Backend agent | [backend-lua-agent](../05-agents/backend-lua-agent.md) |
| Conformance agent | [conform-lua-agent](../05-agents/conform-lua-agent.md) |
| Toolchain pin | Lua 5.4 |

## Mapping

Emits tables; no static typing survives.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | coroutines |
| threads | no |
| generics | none |
| dynamic dispatch | tables |
| reflection | yes |
| filesystem | shim |
| network | shim |
| exceptions | error() |
| defer | to-be-closed |
| source map | none |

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
- Previous: [Ruby 3.3 backend](ruby.md)
- Next: [SQL backend](sql.md)
