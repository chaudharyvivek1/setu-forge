# Missed edge cases

**Doc ID:** LONG-013 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Missed edge cases.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

An edge case is an input the code was never tested on: the empty list, zero, the maximum
value, a unicode string, a null field. The compiler catches the structural cases (a
non-exhaustive match is an error) and the corpus catches the behavioural ones.

The edge-case corpus is a fixed list of 60 inputs applied to every function that takes a
list, a number or a string. It is cheap: each input is one line, and a property test
generated from the corpus runs on every patch that touches a function with an input of that
type.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Wrong file and the path check](wrong-file.md)
- Next: [Budget overrun and the step boundary](budget-overrun.md)
