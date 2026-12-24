# Ruby 3.3 backend

**Doc ID:** BACK-012 | **Type:** backend | **Owner:** [backend-ruby-agent](../05-agents/backend-ruby-agent.md)

> Target for small web services.

| At a glance | |
|---|---|
| Status | experimental |
| Runtime | Ruby 3.3 |
| Backend agent | [backend-ruby-agent](../05-agents/backend-ruby-agent.md) |
| Conformance agent | [conform-ruby-agent](../05-agents/conform-ruby-agent.md) |
| Toolchain pin | Ruby 3.3 |

## Mapping

Emits plain classes; concurrency is limited to threads.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | fibers (shim) |
| threads | yes (GIL) |
| generics | none |
| dynamic dispatch | duck typed |
| reflection | yes |
| filesystem | yes |
| network | net/http |
| exceptions | raise |
| defer | ensure |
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
- Previous: [PHP 8.3 backend](php.md)
- Next: [Lua 5.4 backend](lua.md)
