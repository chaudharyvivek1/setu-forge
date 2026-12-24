# Agent patch review gate

**Doc ID:** PROC-028 | **Type:** process | **Owner:** [process-agent-review-gate-agent](../05-agents/process-agent-review-gate-agent.md)

> An AST diff, a test or a contract, and a lint clean run.

| At a glance | |
|---|---|
| Rule | An AST diff, a test or a contract, and a lint clean run. |
| Owner agent | [process-agent-review-gate-agent](../05-agents/process-agent-review-gate-agent.md) |

## Rule

An AST diff, a test or a contract, and a lint clean run.

## Steps

1. Read the rule and the example in this page.
2. Apply it in the pull request that needs it.
3. Run the check named below; a failure blocks the merge.

## How it is enforced

Checked in CI where a machine can check it; reviewed by the owning agent otherwise.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Agent budget policy](agent-budget.md)
- Next: [Incident process](incident-process.md)
