# TypeScript backend

**Doc ID:** BACK-002 | **Type:** backend | **Owner:** [backend-ts-agent](../05-agents/backend-ts-agent.md)

> Emits source with types kept for IDE navigation.

| At a glance | |
|---|---|
| Status | stable |
| Runtime | TypeScript 5.4+ |
| Backend agent | [backend-ts-agent](../05-agents/backend-ts-agent.md) |
| Conformance agent | [conform-ts-agent](../05-agents/conform-ts-agent.md) |
| Toolchain pin | TypeScript 5.4+ |

## Mapping

Emits .ts with interfaces and discriminated unions; types are re-checked by tsc in CI.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | native async/await |
| threads | worker threads |
| generics | erased, types kept |
| dynamic dispatch | discriminated union |
| reflection | limited (Proxy) |
| filesystem | node:fs |
| network | fetch and node:net |
| exceptions | throw at the boundary only |
| defer | try/finally |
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
- Previous: [JavaScript (ES2022) backend](js.md)
- Next: [Python 3.12 backend](py.md)
