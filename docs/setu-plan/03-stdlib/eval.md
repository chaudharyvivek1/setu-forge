# std.eval

**Doc ID:** STD-058 | **Type:** standard library | **Owner:** [std-eval-agent](../05-agents/std-eval-agent.md)

> Evaluation harness for agent outputs: scorers and datasets.

| At a glance | |
|---|---|
| Effects | async |
| Error type | EvalError |
| Owner agent | [std-eval-agent](../05-agents/std-eval-agent.md) |

## Purpose

Evaluation harness for agent outputs: scorers and datasets.

## Key API

```setu
Scorer, Dataset, run_eval, report
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | async |
| Error type | EvalError |
| Complexity | run_eval is O(n) in the dataset size. |

## Notes

A scorer returns a number and a reason.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [memory](memory.md)
- Next: [policy](policy.md)
