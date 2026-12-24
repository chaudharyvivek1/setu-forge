# Sub-agent operating rules

**Doc ID:** PROC-024 | **Type:** process | **Owner:** [process-agent-operating-rules-agent](../05-agents/process-agent-operating-rules-agent.md)

> One job per agent, a budget, a handoff payload, no silent scope growth.

| At a glance | |
|---|---|
| Rule | One job per agent, a budget, a handoff payload, no silent scope growth. |
| Owner agent | [process-agent-operating-rules-agent](../05-agents/process-agent-operating-rules-agent.md) |

## Rule

One job per agent, a budget, a handoff payload, no silent scope growth.

## Steps

1. Read the rule and the example in this page.
2. Apply it in the pull request that needs it.
3. Run the check named below; a failure blocks the merge.

## How it is enforced

Checked in CI where a machine can check it; reviewed by the owning agent otherwise.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Benchmark method](benchmark-method.md)
- Next: [Agent handoff protocol](agent-handoff.md)
