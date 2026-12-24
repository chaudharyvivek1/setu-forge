# lang group lead

**Doc ID:** AGT-1006 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Leads the lang group: assigns unit owners, reviews their output and escalates to the orchestrator.

| At a glance | |
|---|---|
| Group | lead |
| Level | group lead |
| Tools | read_doc, write_doc, run_check |
| Budget | 25k tokens, 12 min |
| Inputs | a task from the orchestrator |
| Outputs | a reviewed result |

## Mission

Leads the lang group: assigns unit owners, reviews their output and escalates to the orchestrator.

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
- Previous: [Open questions agent](research-open-questions-agent.md)
- Next: [pass group lead](lead-pass-agent.md)
