# Agent patch review gate agent

**Doc ID:** AGT-0973 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the process page and its CI check: An AST diff, a test or a contract, and a lint clean run.

| At a glance | |
|---|---|
| Group | unit-process |
| Level | unit owner |
| Tools | read_process, run_ci, write_doc |
| Budget | 12k tokens, 6 min |
| Inputs | the process rule |
| Outputs | the process page and its CI check |
| Owns document | [09-process/agent-review-gate.md](../09-process/agent-review-gate.md) |

## Mission

Owns the process page and its CI check: An AST diff, a test or a contract, and a lint clean run.

## Definition of done

- The output exists and its own tests pass.
- The change is one work package; scope growth is handed to the orchestrator, not done silently.
- The document or pass it owns is linked from its folder index.

## Handoff

A handoff payload names the files changed, the test evidence and any open question. The next agent reads the payload, not the chat.

## Escalation

- Two failed attempts on the same cause: hand off to the group lead with the trace.
- A scope change, a blocked gate or a budget overrun: hand off to the orchestrator.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Agent budget policy agent](process-agent-budget-agent.md)
- Next: [Incident process agent](process-incident-process-agent.md)
