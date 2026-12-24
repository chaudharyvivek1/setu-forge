# Index keeper

**Doc ID:** AGT-0083 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Maintains INDEX.md and every folder index; fails the build on a broken link.

| At a glance | |
|---|---|
| Group | knowledge |
| Level | role |
| Tools | read_doc, read_index, write_doc |
| Budget | 20k tokens, 10 min |
| Inputs | the task from the orchestrator |
| Outputs | an index or glossary update |

## Mission

Maintains INDEX.md and every folder index; fails the build on a broken link.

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
- Previous: [Support agent](support-agent.md)
- Next: [Glossary keeper](glossary-keeper.md)
