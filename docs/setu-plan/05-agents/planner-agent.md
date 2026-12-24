# Planner agent

**Doc ID:** AGT-0027 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Turns a goal into a numbered plan with acceptance checks before any code is written.

| At a glance | |
|---|---|
| Group | platform |
| Level | role |
| Tools | read_trace, read_task, call_agent, write_report |
| Budget | 30k tokens, 10 min |
| Inputs | the task from the orchestrator |
| Outputs | a decision or a handoff payload |

## Mission

Turns a goal into a numbered plan with acceptance checks before any code is written.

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
- Previous: [Orchestrator agent](orchestrator-agent.md)
- Next: [Reviewer agent](reviewer-agent.md)
