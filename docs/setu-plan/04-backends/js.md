# JavaScript (ES2022) backend

**Doc ID:** BACK-001 | **Type:** backend | **Owner:** [backend-js-agent](../05-agents/backend-js-agent.md)

> Primary target for web and serverless.

| At a glance | |
|---|---|
| Status | stable |
| Runtime | Node 20+ and browsers |
| Backend agent | [backend-js-agent](../05-agents/backend-js-agent.md) |
| Conformance agent | [conform-js-agent](../05-agents/conform-js-agent.md) |
| Toolchain pin | Node 20+ and browsers |

## Mapping

Emits ES modules, const/let, native Map/Set, BigInt above 2^53.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | native async/await |
| threads | worker threads |
| generics | erased |
| dynamic dispatch | object plus tag |
| reflection | limited (Proxy) |
| filesystem | node:fs, none in a browser |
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
- Next: [TypeScript backend](ts.md)
