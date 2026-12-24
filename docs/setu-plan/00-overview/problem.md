# The problem: agents write code three times and debug blind

**Doc ID:** OVR-002 | **Type:** overview | **Owner:** spec-writer-agent

> The problem: agents write code three times and debug blind.

An agent asked to add a feature to a codebase that has JavaScript, Python and Java
services writes three implementations. It reads the same files again on every turn.
When a test fails, it reads a stack trace, guesses, and tries again. Three costs follow.

| Cost | What it looks like | Where it hurts |
|---|---|---|
| Duplicated output | Three implementations of one rule | Drift: the Java version and the Python version disagree within a month |
| Token burn | Re-reading context on every turn | A 40-turn task reads 300k tokens of files it already saw |
| Blind debugging | A stack trace with no contract, no type, no effect list | Three to six failed repair attempts per bug |

Existing tools address parts of this. TypeScript covers the browser, mypy covers Python,
and each has its own error format and its own type rules. None of them shares one type
system across targets, so the agent must learn and satisfy each one separately.

The gap is a language whose semantics do not change when the target changes, and a
compiler that speaks to an agent directly: structured diagnostics, a compact context
pack, a cost estimate, and a deterministic build.

---

## Related

- [Folder index](INDEX.md)
