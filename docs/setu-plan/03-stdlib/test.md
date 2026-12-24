# std.test

**Doc ID:** STD-045 | **Type:** standard library | **Owner:** [std-test-agent](../05-agents/std-test-agent.md)

> Test declarations, assertions and fixtures.

| At a glance | |
|---|---|
| Effects | io |
| Error type | TestFailure |
| Owner agent | [std-test-agent](../05-agents/std-test-agent.md) |

## Purpose

Test declarations, assertions and fixtures.

## Key API

```setu
@test, assert_eq, fixture, mock
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | io |
| Error type | TestFailure |
| Complexity | @test discovery is O(n) in the test count. |

## Notes

A test file is a normal module with @test functions.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [serde](serde.md)
- Next: [prop](prop.md)
