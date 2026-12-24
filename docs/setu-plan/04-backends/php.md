# PHP 8.3 backend

**Doc ID:** BACK-011 | **Type:** backend | **Owner:** [backend-php-agent](../05-agents/backend-php-agent.md)

> Target for existing web estates.

| At a glance | |
|---|---|
| Status | experimental |
| Runtime | PHP 8.3 |
| Backend agent | [backend-php-agent](../05-agents/backend-php-agent.md) |
| Conformance agent | [conform-php-agent](../05-agents/conform-php-agent.md) |
| Toolchain pin | PHP 8.3 |

## Mapping

Emits readonly classes, enums, and a Result helper.

## Feature matrix

| Feature | How this target does it |
|---|---|
| async | fibers |
| threads | no |
| generics | none (erased) |
| dynamic dispatch | interface |
| reflection | Reflection API |
| filesystem | yes |
| network | streams |
| exceptions | throw |
| defer | try/finally |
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
- Previous: [Kotlin 1.9 backend](kotlin.md)
- Next: [Ruby 3.3 backend](ruby.md)
