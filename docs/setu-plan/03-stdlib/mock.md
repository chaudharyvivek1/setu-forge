# std.mock

**Doc ID:** STD-047 | **Type:** standard library | **Owner:** [std-mock-agent](../05-agents/std-mock-agent.md)

> Effect handlers for tests: fake net, fs, clock.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-mock-agent](../05-agents/std-mock-agent.md) |

## Purpose

Effect handlers for tests: fake net, fs, clock.

## Key API

```setu
FakeNet, FakeFs, FakeClock, FakeDb
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | Every handler records its calls: O(n) in the call count. |

## Notes

Handlers record every call for assertions.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [prop](prop.md)
- Next: [ffi](ffi.md)
