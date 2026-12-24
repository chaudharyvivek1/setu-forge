# Incident process agent

**Doc ID:** AGT-0974 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the process page and its CI check: Severity levels, the owner, the postmortem within five days.

| At a glance | |
|---|---|
| Group | unit-process |
| Level | unit owner |
| Tools | read_process, run_ci, write_doc |
| Budget | 12k tokens, 6 min |
| Inputs | the process rule |
| Outputs | the process page and its CI check |
| Owns document | [09-process/incident-process.md](../09-process/incident-process.md) |

## Mission

Owns the process page and its CI check: Severity levels, the owner, the postmortem within five days.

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
- Previous: [Agent patch review gate agent](process-agent-review-gate-agent.md)
- Next: [Document index rule agent](process-docs-index-rule-agent.md)
