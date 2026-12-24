# std.rand

**Doc ID:** STD-040 | **Type:** standard library | **Owner:** [std-rand-agent](../05-agents/std-rand-agent.md)

> Random numbers behind the random effect.

| At a glance | |
|---|---|
| Effects | random |
| Error type | none |
| Owner agent | [std-rand-agent](../05-agents/std-rand-agent.md) |

## Purpose

Random numbers behind the random effect.

## Key API

```setu
int, float, choice, shuffle
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | random |
| Error type | none |
| Complexity | int and float are O(1); shuffle is O(n). |

## Notes

A seeded generator is used in tests for replay.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [fmt](fmt.md)
- Next: [time](time.md)
