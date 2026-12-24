# Migration guide agent

**Doc ID:** AGT-0044 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Writes the migration note for every breaking change, with a before and after example.

| At a glance | |
|---|---|
| Group | docs |
| Level | role |
| Tools | read_source, read_spec, write_doc, link_check |
| Budget | 25k tokens, 10 min |
| Inputs | the task from the orchestrator |
| Outputs | a document with verified links |

## Mission

Writes the migration note for every breaking change, with a before and after example.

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
- Previous: [Changelog agent](changelog-agent.md)
- Next: [Syntax designer](syntax-designer.md)
