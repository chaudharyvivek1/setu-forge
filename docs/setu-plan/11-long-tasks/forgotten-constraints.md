# Forgotten constraints and the constraint pin

**Doc ID:** LONG-007 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Forgotten constraints and the constraint pin.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A constraint stated at the start of a task ("do not change the public API", "keep the
function pure", "this file is generated") is the easiest thing to lose by step 30.

A constraint pin is a one-line record attached to the task: the text, the scope it applies
to, and the check that enforces it. Where a check exists, the pin names it: the API freeze is
a diff against the exported signature list, purity is the effect checker, a generated file
is a header marker. Where no check exists, the pin is a review item for the reviewer agent.

A constraint without a check is a request, not a constraint. The plan treats the two
differently: the first is enforced by CI, the second is a line in the review checklist.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Duplicate helpers and the AST duplicate check](duplicate-helpers.md)
- Next: [Scope creep and the patch review gate](scope-creep.md)
