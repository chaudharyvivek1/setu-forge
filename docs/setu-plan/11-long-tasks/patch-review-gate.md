# The patch review gate

**Doc ID:** LONG-020 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> The patch review gate.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

The gate takes an AST diff and the ledger and returns accept, ask or reject. It checks that
every change maps to a ledger line, that no file outside the ledger was touched, that a
behaviour change has a test or a contract, and that the lint set is clean.

The gate is a tool with a fixed rule set, so its verdict is reproducible and auditable. The
reviewer agent adds judgement on top; it does not replace the gate.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Verification gates at each step boundary](verification-gates.md)
- Next: [Regression memory: every fixed bug becomes a case](regression-memory.md)
