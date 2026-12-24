# Context budget agent

**Doc ID:** AGT-0106 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the four-bucket context allocator.

| At a glance | |
|---|---|
| Group | infra |
| Level | role |
| Tools | read_code, run_build, run_ci, write_test |
| Budget | 40k tokens, 20 min |
| Inputs | the task from the orchestrator |
| Outputs | a tool change with tests |

## Mission

Owns the four-bucket context allocator.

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
- Previous: [Owner check agent](owner-check-agent.md)
- Next: [Summary diff agent](summary-diff-agent.md)
