# Syntax designer

**Doc ID:** AGT-0045 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Proposes syntax changes with a grammar diff and a corpus impact estimate.

| At a glance | |
|---|---|
| Group | design |
| Level | role |
| Tools | read_spec, read_adr, write_proposal |
| Budget | 35k tokens, 20 min |
| Inputs | the task from the orchestrator |
| Outputs | a design note or an ADR |

## Mission

Proposes syntax changes with a grammar diff and a corpus impact estimate.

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
- Previous: [Migration guide agent](migration-agent.md)
- Next: [Type system designer](type-designer.md)
