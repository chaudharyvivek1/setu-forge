# Python 3.12 backend

**Doc ID:** BACK-003 | **Type:** backend | **Owner:** [backend-py-agent](../05-agents/backend-py-agent.md)

> Primary target for data and ML code.

| At a glance | |
|---|---|
| Status | stable |
| Runtime | CPython 3.12 |
| Backend agent | [backend-py-agent](../05-agents/backend-py-agent.md) |
| Conformance agent | [conform-py-agent](../05-agents/conform-py-agent.md) |
| Toolchain pin | CPython 3.12 |

## Mapping

Emits dataclasses, typing.Optional, asyncio, and a small Result helper.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | asyncio |
| threads | threading (GIL) |
| generics | erased with typing |
| dynamic dispatch | Protocol plus class |
| reflection | inspect |
| filesystem | builtins.open |
| network | asyncio plus http |
| exceptions | raise at the boundary only |
| defer | with/finally |
| source map | full |

## Conformance

The backend passes the shared corpus before it is marked stable. Current status: stable.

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
- Previous: [TypeScript backend](ts.md)
- Next: [Java 21 backend](java.md)
