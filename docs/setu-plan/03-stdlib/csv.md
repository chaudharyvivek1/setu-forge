# std.csv

**Doc ID:** STD-011 | **Type:** standard library | **Owner:** [std-csv-agent](../05-agents/std-csv-agent.md)

> Streaming CSV reader and writer with typed row decoding.

| At a glance | |
|---|---|
| Effects | fs |
| Error type | CsvError |
| Owner agent | [std-csv-agent](../05-agents/std-csv-agent.md) |

## Purpose

Streaming CSV reader and writer with typed row decoding.

## Key API

```setu
Reader, Writer, read_all
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | fs |
| Error type | CsvError |
| Complexity | Streaming reader is O(1) per row; read_all is O(n) memory. |

## Notes

Streams rows; never loads the whole file by default.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [yaml](yaml.md)
- Next: [regex](regex.md)
