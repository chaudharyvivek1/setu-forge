# SQL backend

**Doc ID:** BACK-014 | **Type:** backend | **Owner:** [backend-sql-agent](../05-agents/backend-sql-agent.md)

> Compiles query and schema modules to SQL DDL and DML.

| At a glance | |
|---|---|
| Status | experimental |
| Runtime | PostgreSQL 16 / SQLite 3.45 |
| Backend agent | [backend-sql-agent](../05-agents/backend-sql-agent.md) |
| Conformance agent | [conform-sql-agent](../05-agents/conform-sql-agent.md) |
| Toolchain pin | PostgreSQL 16 / SQLite 3.45 |

## Mapping

Emits parameterised statements and migrations; not a general backend.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | not applicable |
| threads | not applicable |
| generics | not applicable |
| dynamic dispatch | not applicable |
| reflection | schema catalog |
| filesystem | no |
| network | no |
| exceptions | SQLSTATE error |
| defer | transaction |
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
- Previous: [Lua 5.4 backend](lua.md)
- Next: [WebAssembly backend](wasm.md)
