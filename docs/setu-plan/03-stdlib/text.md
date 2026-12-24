# std.text

**Doc ID:** STD-004 | **Type:** standard library | **Owner:** [std-text-agent](../05-agents/std-text-agent.md)

> Grapheme, word and sentence segmentation for human text.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-text-agent](../05-agents/std-text-agent.md) |

## Purpose

Grapheme, word and sentence segmentation for human text.

## Key API

```setu
graphemes, words, sentences, normalize
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | Segmentation is O(n) and allocates a grapheme list. |

## Notes

Uses the Unicode data version recorded in the lock file.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [string](string.md)
- Next: [math](math.md)
