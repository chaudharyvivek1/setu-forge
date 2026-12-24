# Agent handoff protocol

**Doc ID:** PROC-025 | **Type:** process | **Owner:** [process-agent-handoff-agent](../05-agents/process-agent-handoff-agent.md)

> The payload schema, the acknowledgement and the failure path.

| At a glance | |
|---|---|
| Rule | The payload schema, the acknowledgement and the failure path. |
| Owner agent | [process-agent-handoff-agent](../05-agents/process-agent-handoff-agent.md) |

## Rule

The payload schema, the acknowledgement and the failure path.

## Steps

1. Read the rule and the example in this page.
2. Apply it in the pull request that needs it.
3. Run the check named below; a failure blocks the merge.

## How it is enforced

Checked in CI where a machine can check it; reviewed by the owning agent otherwise.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Sub-agent operating rules](agent-operating-rules.md)
- Next: [Agent memory and context rules](agent-memory.md)
